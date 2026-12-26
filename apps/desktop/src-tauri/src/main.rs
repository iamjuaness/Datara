// Prevents an additional console window on Windows in release builds. Do not remove.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // An assistant starts the same program with this argument, and gets no window.
    if std::env::args().nth(1).as_deref() == Some("mcp") {
        datara_desktop_lib::run_mcp();
    } else {
        datara_desktop_lib::run();
    }
}
