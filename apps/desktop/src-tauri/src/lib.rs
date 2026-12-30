//! Datara desktop app.
//!
//! This crate starts the Tauri runtime, registers the commands and connects
//! the system dependencies. Keep it small.

mod assistant;
mod commands;
mod error;
mod logging;

use datara_shared::redact::redact_home;
use datara_storage::archive::ProjectArchive;
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteProjectRepository;
use tauri::Manager;

use datara_application::refresh::RefreshService;
use datara_infrastructure::plugins::WasmPlugins;
use datara_infrastructure::polars::{PolarsDatasetReader, PolarsTabularReader};
use datara_infrastructure::python::{PythonNotebooks, PythonWorker};
use datara_storage::sqlite::{
    SqliteAnalysisRepository, SqliteConnectionRepository, SqliteDatasetRepository,
    SqliteFlowRepository, SqliteJobRepository, SqliteModelRepository, SqliteVisualRepository,
};

use crate::commands::datasets::Datasets;
use crate::commands::flow::Flows;
use crate::commands::imports::Imports;
use crate::commands::jobs::{EventNotifier, Jobs};
use crate::commands::models::Models;
use crate::commands::notebook::Notebooks;
use crate::commands::projects::Projects;
use crate::commands::statistics::Statistics;
use crate::commands::visuals::Visuals;

/// The engine makes and frees many blocks from some threads. On Windows, this allocator makes the
/// charts and the profile about 20% faster, see `docs/development/performance.md`.
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

/// The name of the app and the files of the window. One function, so the program has them one time.
fn context() -> tauri::Context {
    tauri::generate_context!()
}

/// Connects an assistant with the open window, on the standard input and output.
pub fn run_mcp() {
    // The same folder as `app_data_dir`, which needs a running app.
    if let Some(data) = std::env::var_os("APPDATA") {
        let identifier = &context().config().identifier.clone();
        assistant::mcp::run(&std::path::Path::new(&data).join(identifier));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[expect(
    clippy::expect_used,
    reason = "the app cannot continue if the Tauri runtime does not start"
)]
pub fn run() {
    // A table with many steps makes a deep plan. The default stack of 2 MB can be too small for it,
    // and then the app stops. This runtime lives until the app ends.
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .thread_stack_size(8 * 1024 * 1024)
        .build()
        .expect("the Tokio runtime starts");
    tauri::async_runtime::set(runtime.handle().clone());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            logging::init(app.path().app_log_dir().ok().as_deref());
            tracing::info!(version = %app.package_info().version, "Datara started");

            let data_dir = app.path().app_data_dir()?;
            let db_path = data_dir.join("app").join("metadata.db");
            let opened = datara_storage::sqlite::open_with_copies(&db_path);
            let (pool, restored) = tauri::async_runtime::block_on(opened).inspect_err(|err| {
                let detail = err.detail().unwrap_or_else(|| err.message());
                let detail = redact_home(detail, std::env::home_dir().as_deref());
                tracing::error!(%detail, "the metadata database could not be opened");
            })?;
            if let Some(date) = &restored {
                tracing::error!(%date, "the metadata database was damaged, a copy took its place");
            }
            app.manage(commands::app::Restored(restored));
            let jobs = Jobs::new(
                SqliteJobRepository::new(pool.clone()),
                EventNotifier::new(app.handle().clone()),
                datara_application::jobs::MAX_RUNNING_JOBS,
            );
            // shortcut: an interrupted import can leave a partial dataset folder. Remove folders
            // without a dataset record here when disk use becomes a problem.
            match tauri::async_runtime::block_on(jobs.recover()) {
                Ok(0) => {}
                Ok(count) => {
                    tracing::warn!(count, "jobs of the previous run were marked as failed")
                }
                Err(err) => {
                    let detail = err.detail().unwrap_or_else(|| err.message());
                    tracing::error!(%detail, "the jobs of the previous run could not be recovered");
                }
            }
            app.manage(jobs.clone());
            let storage = LocalStorageProvider::new(data_dir.clone());
            storage.clear_temporary_files();
            app.manage(ProjectArchive::new(pool.clone(), storage.clone()));
            let plugins = WasmPlugins::new(data_dir.join("plugins"));
            let imports = Imports::new(
                SqliteProjectRepository::new(pool.clone()),
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                PolarsTabularReader::new(plugins.clone()),
            );
            app.manage(plugins);
            app.manage(imports.clone());
            let datasets = Datasets::new(
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                PolarsDatasetReader::default(),
            );
            // The worker files are read-only resources. The environment goes to the data folder.
            let packages = data_dir.join("python").join("notebook-packages");
            let worker = PythonWorker::new(
                app.path().resource_dir()?.join("worker"),
                data_dir.join("python").join("worker-env"),
            )
            .with_packages(packages.clone());
            let connections = commands::connections::service(
                SqliteConnectionRepository::new(pool.clone()),
                worker.clone(),
            );
            app.manage(connections.clone());
            let flows = Flows::new(
                RefreshService::new(imports, datasets.clone(), connections),
                datasets.clone(),
                SqliteFlowRepository::new(pool.clone()),
            );
            app.manage(flows.clone());
            tauri::async_runtime::spawn(commands::flow::run_schedules(flows, jobs));
            app.manage(Statistics::new(
                datasets.clone(),
                worker.clone(),
                SqliteAnalysisRepository::new(pool.clone()),
            ));
            app.manage(commands::ai::service(
                SqliteProjectRepository::new(pool.clone()),
                datasets.clone(),
            ));
            app.manage(commands::kaggle::service(datasets.clone()));
            app.manage(Notebooks::new(
                datasets.clone(),
                PythonNotebooks::new(worker.clone(), packages),
            ));
            app.manage(Models::new(
                datasets.clone(),
                worker,
                SqliteModelRepository::new(pool.clone()),
            ));
            app.manage(datasets);
            app.manage(Visuals::new(
                SqliteVisualRepository::new(pool.clone()),
                storage.clone(),
            ));
            app.manage(Projects::new(SqliteProjectRepository::new(pool), storage));
            app.manage(assistant::Assistant::new(&data_dir));
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = assistant::serve(handle).await {
                    tracing::error!(%err, "an assistant cannot use the app");
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::app_get_info,
            commands::assistant::assistant_get,
            commands::assistant::assistant_set,
            commands::projects::project_create,
            commands::projects::project_list,
            commands::projects::project_get,
            commands::projects::project_update,
            commands::projects::project_delete,
            commands::projects::project_save_file,
            commands::projects::project_open_file,
            commands::projects::project_save_all,
            commands::imports::import_list_sheets,
            commands::imports::import_web,
            commands::imports::import_zip_files,
            commands::imports::import_unzip,
            commands::imports::import_sample,
            commands::imports::import_layout,
            commands::imports::import_preview,
            commands::imports::import_dataset,
            commands::flow::flow_get,
            commands::flow::flow_refresh,
            commands::flow::flow_save_schedule,
            commands::flow::dataset_refresh,
            commands::connections::connection_list,
            commands::connections::connection_save,
            commands::connections::connection_delete,
            commands::connections::connection_tables,
            commands::connections::connection_preview,
            commands::connections::connection_import,
            commands::datasets::dataset_list,
            commands::datasets::dataset_get,
            commands::datasets::dataset_preview,
            commands::datasets::dataset_delete,
            commands::datasets::dataset_versions,
            commands::datasets::dataset_apply_recipe,
            commands::datasets::dataset_derive,
            commands::datasets::dataset_rename,
            commands::datasets::dataset_export,
            commands::handoff::project_handoff,
            commands::datasets::dataset_rules,
            commands::datasets::dataset_save_rules,
            commands::datasets::dataset_catalog,
            commands::datasets::dataset_save_catalog,
            commands::datasets::dataset_check_rules,
            commands::datasets::dataset_profile,
            commands::datasets::dataset_profile_run,
            commands::jobs::job_get,
            commands::jobs::job_list,
            commands::jobs::job_cancel,
            commands::visuals::chart_list,
            commands::visuals::dashboard_list,
            commands::visuals::document_get,
            commands::visuals::document_save,
            commands::visuals::chart_export_png,
            commands::visuals::report_save,
            commands::visuals::report_save_pptx,
            commands::visuals::notebook_save_file,
            commands::notebook::notebook_state,
            commands::notebook::notebook_run,
            commands::notebook::notebook_interrupt,
            commands::notebook::notebook_stop,
            commands::notebook::notebook_packages,
            commands::notebook::notebook_install,
            commands::notebook::notebook_set_python,
            commands::statistics::statistics_status,
            commands::statistics::statistics_run,
            commands::statistics::analysis_list,
            commands::statistics::analysis_delete,
            commands::models::model_train,
            commands::models::model_list,
            commands::models::model_delete,
            commands::models::model_predict,
            commands::models::model_predict_one,
            commands::models::model_check,
            commands::kaggle::kaggle_has_key,
            commands::kaggle::kaggle_set_key,
            commands::kaggle::kaggle_delete_key,
            commands::kaggle::kaggle_download,
            commands::kaggle::kaggle_check,
            commands::kaggle::kaggle_submit,
            commands::kaggle::kaggle_submissions,
            commands::kaggle::kaggle_push_notebook,
            commands::kaggle::kaggle_notebook_run,
            commands::kaggle::kaggle_submit_notebook,
            commands::ai::ai_status,
            commands::ai::ai_models,
            commands::ai::ai_set_key,
            commands::ai::ai_delete_key,
            commands::ai::ai_ask,
            commands::ai::ai_plan,
            commands::ai::ai_research,
            commands::ai::ai_conclude,
            commands::plugins::plugin_list,
            commands::plugins::plugin_install,
            commands::plugins::plugin_remove,
        ])
        .run(context())
        .expect("failed to start the Tauri application");
}
