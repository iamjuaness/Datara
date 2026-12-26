\# \*\*Especificación técnica definitiva \*\*

\*\* Datara — Discover what data holds \*\*

Arquitectura definida

Desktop-first

Rust + React

Local-first

\*\*Versión del documento:\*\* 1.0 — Arquitectura técnica inicial\\\
\*\*Estado:\*\* Base de implementación aprobada\\\
\*\*Objetivo:\*\* Construir una plataforma profesional de análisis de datos, inicialmente para uso personal, pero preparada para distribución comercial, extensiones e integraciones empresariales.

\## \*\*1. Decisiones definitivas del producto\*\*

Las cuatro decisiones quedan establecidas como restricciones arquitectónicas:

\| Dimensión          \| Decisión                                      \|\
\| ------------------ \| --------------------------------------------- \|\
\| Plataforma         \| Desktop                                       \|\
\| Backend principal  \| Rust                                          \|\
\| Framework desktop  \| Tauri 2                                       \|\
\| Frontend           \| React + TypeScript                            \|\
\| Integración Python \| Worker independiente                          \|\
\| Distribución       \| Personal y comercial                          \|\
\| Procesamiento      \| Local-first                                   \|\
\| Proveedores        \| Intercambiables                               \|\
\| Almacenamiento     \| Local, con adaptadores cloud futuros          \|\
\| Arquitectura       \| Modular, extensible y orientada a capacidades \|

\### \*\*1.1. Objetivo arquitectónico\*\*

La aplicación tendrá un núcleo de procesamiento local que pueda funcionar sin conexión a Internet y sin credenciales de servicios externos.

Las capacidades comerciales serán complementos, no dependencias estructurales.

Esto implica que:

\- Rust controla el ciclo de vida de la aplicación y sus operaciones.\
\- React controla la experiencia de usuario.\
\- Polars y DuckDB proporcionan los motores analíticos iniciales.\
\- Python ejecuta funcionalidades científicas especializadas en procesos independientes.\
\- SQLite conserva los metadatos.\
\- Parquet conserva los datasets procesados.\
\- Arrow facilita el intercambio de datos.\
\- Los proveedores externos se conectan mediante interfaces.\
\- Tauri gestiona la comunicación entre frontend y backend.

\## \*\*2. Arquitectura definitiva\*\*

La arquitectura elegida será un \*\*Modular Monolith con Hexagonal Architecture y Ports & Adapters\*\*.

Esta decisión es importante.

No empezaremos con microservicios. Para una aplicación desktop local, introducir servicios independientes para cada módulo aumentaría la complejidad de instalación, comunicación, depuración y mantenimiento.

En su lugar, tendremos un único proceso principal Rust, organizado en módulos independientes, y procesos auxiliares para los runtimes que lo necesiten.

La aplicación podrá evolucionar posteriormente hacia una arquitectura distribuida sin tener que reescribir sus contratos de dominio.

\### \*\*2.1. Diagrama general\*\*

\## \*\*Arquitectura lógica definitiva\*\*

\*\*PRESENTATION\*\*

React

React + TypeScript

Zustand

TanStack Query

ECharts

Radix UI

React Router

Typed IPC · Tauri Commands · Events

\*\*APPLICATION\*\*

Rust

Project Use Cases

Dataset Use Cases

Import Orchestration

Job Manager

Provider Registry

Event Dispatcher

Application Services

Access Policies

Domain Ports

\*\*DOMAIN + CORE\*\*

Projects

Datasets

Data Sources

Data Quality

Transformations

Analysis

Providers

Storage

Jobs

Security

Infrastructure Adapters

\*\*INFRASTRUCTURE\*\*

Polars

DuckDB

SQLite

Parquet / Arrow

XLSX / CSV

Python Worker

Local Filesystem

Plugin Adapters

\*\*Local\*\*

Files · DB · Cache

\*\*External\*\*

AI · Cloud · APIs

\### \*\*2.2. Reglas de dependencia\*\*

Se establecerán las siguientes reglas obligatorias:

1\. Domain no depende de Infrastructure.\
2\. Application depende de Domain y de contratos.\
3\. Infrastructure implementa contratos definidos por Domain o Application.\
4\. Frontend no accede directamente a los motores de datos.\
5\. Los módulos no se comunican accediendo a las estructuras internas de otros módulos.\
6\. Las operaciones de larga duración se ejecutan mediante Jobs.\
7\. Los proveedores comerciales no pueden convertirse en dependencias obligatorias del core.\
8\. Los resultados analíticos deben registrar su procedencia.

\*\*Ejemplo:\*\* el módulo de importación no conocerá la implementación interna de Polars. Solicitará la importación a través de un contrato. La infraestructura decidirá qué adaptador utilizar.

\## \*\*3. Estructura definitiva del monorepo\*\*

Se utilizará un monorepo con Cargo Workspace y pnpm Workspace.

La organización separará cinco grandes áreas:

1\. Aplicaciones.\
2\. Crates del core.\
3\. Paquetes frontend.\
4\. Runtimes auxiliares.\
5\. Documentación, pruebas y herramientas.

\### \*\*3.1. Estructura de carpetas\*\*

\`\`\`\
data-platform/\
│\
├── apps/\
│   └── desktop/\
│       ├── src/\
│       │   ├── app/\
│       │   │   ├── providers/\
│       │   │   ├── router/\
│       │   │   └── App.tsx\
│       │   │\
│       │   ├── components/\
│       │   │   ├── layout/\
│       │   │   ├── navigation/\
│       │   │   └── feedback/\
│       │   │\
│       │   ├── features/\
│       │   │   ├── home/\
│       │   │   ├── projects/\
│       │   │   ├── datasets/\
│       │   │   ├── imports/\
│       │   │   └── settings/\
│       │   │\
│       │   ├── hooks/\
│       │   ├── lib/\
│       │   ├── stores/\
│       │   ├── styles/\
│       │   └── main.tsx\
│       │\
│       ├── src-tauri/\
│       │   ├── capabilities/\
│       │   ├── icons/\
│       │   ├── permissions/\
│       │   ├── src/\
│       │   │   ├── commands/\
│       │   │   ├── events/\
│       │   │   ├── state/\
│       │   │   ├── error.rs\
│       │   │   ├── lib.rs\
│       │   │   └── main.rs\
│       │   ├── build.rs\
│       │   ├── Cargo.toml\
│       │   └── tauri.conf.json\
│       │\
│       ├── index.html\
│       ├── package.json\
│       ├── tsconfig.json\
│       └── vite.config.ts\
│\
├── crates/\
│   ├── domain/\
│   │   └── src/\
│   │       ├── project/\
│   │       ├── dataset/\
│   │       ├── datasource/\
│   │       ├── job/\
│   │       ├── provider/\
│   │       ├── error/\
│   │       └── lib.rs\
│   │\
│   ├── application/\
│   │   └── src/\
│   │       ├── projects/\
│   │       ├── datasets/\
│   │       ├── imports/\
│   │       ├── jobs/\
│   │       ├── providers/\
│   │       └── lib.rs\
│   │\
│   ├── core/\
│   │   └── src/\
│   │       ├── registry/\
│   │       ├── events/\
│   │       ├── execution/\
│   │       └── lib.rs\
│   │\
│   ├── infrastructure/\
│   │   └── src/\
│   │       ├── filesystem/\
│   │       ├── sqlite/\
│   │       ├── polars/\
│   │       ├── duckdb/\
│   │       ├── excel/\
│   │       ├── csv/\
│   │       └── lib.rs\
│   │\
│   ├── storage/\
│   │   └── src/\
│   │       ├── project\_store/\
│   │       ├── dataset\_store/\
│   │       ├── metadata\_store/\
│   │       └── lib.rs\
│   │\
│   └── shared/\
│       └── src/\
│           ├── ids.rs\
│           ├── pagination.rs\
│           ├── time.rs\
│           └── lib.rs\
│\
├── packages/\
│   ├── contracts/\
│   ├── ui/\
│   ├── charts/\
│   ├── api-client/\
│   └── config/\
│\
├── runtimes/\
│   └── python/\
│       ├── worker/\
│       │   ├── src/\
│       │   ├── tests/\
│       │   └── pyproject.toml\
│       ├── environments/\
│       └── README.md\
│\
├── plugins/\
│   ├── connectors/\
│   ├── ai-providers/\
│   ├── exporters/\
│   └── analytics/\
│\
├── docs/\
│   ├── architecture/\
│   │   ├── overview.md\
│   │   ├── dependency-rules.md\
│   │   └── data-flow.md\
│   ├── adr/\
│   ├── specifications/\
│   ├── contracts/\
│   ├── development/\
│   └── security/\
│\
├── tests/\
│   ├── integration/\
│   ├── fixtures/\
│   ├── performance/\
│   └── e2e/\
│\
├── benchmarks/\
├── scripts/\
├── .github/\
│   └── workflows/\
│\
├── Cargo.toml\
├── Cargo.lock\
├── package.json\
├── pnpm-workspace.yaml\
├── rust-toolchain.toml\
├── .gitignore\
├── LICENSE\
└── README.md\
\`\`\`

\### \*\*3.2. Responsabilidad de cada crate\*\*

\| Crate            \| Responsabilidad                                           \|\
\| ---------------- \| --------------------------------------------------------- \|\
\| \`domain\`         \| Entidades, value objects, reglas e interfaces de dominio. \|\
\| \`application\`    \| Casos de uso y orquestación.                              \|\
\| \`core\`           \| Registro de capacidades, eventos y ejecución.             \|\
\| \`infrastructure\` \| Implementaciones de motores y adaptadores.                \|\
\| \`storage\`        \| Persistencia y repositorios.                              \|\
\| \`shared\`         \| Tipos técnicos compartidos sin lógica de negocio.         \|

Una precisión importante: \`core\` no debe convertirse en un contenedor de toda la lógica del proyecto. Las reglas del negocio viven en \`domain\` y \`application\`.

\### \*\*3.3. Grafo de dependencias\*\*

\\#chatgpt-mermaid-\\\_r\_4e4\\\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(237, 237, 237);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .error-icon{fill:rgb(48, 48, 48);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .error-text{fill:rgb(237, 237, 237);stroke:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .marker.cross{stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4e4\\\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ p{margin:0;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .cluster-label text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .cluster-label span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .label text,#chatgpt-mermaid-\\\_r\_4e4\\\_ span{fill:rgb(237, 237, 237);color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node path{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .rough-node .label text,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node .label text,#chatgpt-mermaid-\\\_r\_4e4\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4e4\\\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .rough-node .label,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node .label,#chatgpt-mermaid-\\\_r\_4e4\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4e4\\\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .root .anchor path{fill:rgb(175, 175, 175)!important;stroke-width:0;stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .arrowheadPath{fill:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgePath .path{stroke:rgb(175, 175, 175);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .flowchart-link{stroke:rgb(175, 175, 175);fill:none;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgeLabel{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgeLabel p{background-color:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgeLabel rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .labelBkg{background-color:rgba(0, 0, 0, 0.5);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .cluster rect{fill:rgb(48, 48, 48);stroke:rgba(255, 255, 255, 0.15);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .cluster text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .cluster span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(48, 48, 48);border:1px solid rgba(255, 255, 255, 0.15);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4e4\\\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .icon-shape,#chatgpt-mermaid-\\\_r\_4e4\\\_ .image-shape{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .icon-shape p,#chatgpt-mermaid-\\\_r\_4e4\\\_ .image-shape p{background-color:rgb(0, 0, 0);padding:2px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .icon-shape .label rect,#chatgpt-mermaid-\\\_r\_4e4\\\_ .image-shape .label rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node rect,#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].cluster rect,#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node polygon{stroke:url(#chatgpt-mermaid-\\\_r\_4e4\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node path{stroke:url(#chatgpt-mermaid-\\\_r\_4e4\\\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node circle{stroke:url(#chatgpt-mermaid-\\\_r\_4e4\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].icon-shape .icon{fill:url(#chatgpt-mermaid-\\\_r\_4e4\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4e4\\\_ \[data-look="neo"\].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\\\_r\_4e4\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node tspan\[font-weight="normal"\],#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgeLabels tspan\[font-weight="normal"\]{font-weight:600;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4e4\\\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .edgePaths .flowchart-link{stroke:rgb(175, 175, 175);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\\\_r\_4e4\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4e4\\\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Desktop / TauriApplicationInfrastructureStorageDomainSharedCorePolarsDuckDBCalamineSQLite

Las flechas representan dependencias de compilación. La aplicación desktop será el punto de composición que conecta las implementaciones con los casos de uso.

\## \*\*4. Tecnologías y dependencias definitivas\*\*

La selección busca minimizar dependencias innecesarias, evitar duplicar funcionalidades y mantener una distribución razonable.

\### \*\*4.1. Backend Rust\*\*

\| Dependencia          \| Función                               \| Prioridad \|\
\| -------------------- \| ------------------------------------- \| --------- \|\
\| \`tokio\`              \| Runtime asíncrono                     \| P0        \|\
\| \`serde\`              \| Serialización                         \| P0        \|\
\| \`serde\_json\`         \| JSON                                  \| P0        \|\
\| \`thiserror\`          \| Errores tipados                       \| P0        \|\
\| \`anyhow\`             \| Contexto de errores internos          \| P0        \|\
\| \`uuid\`               \| Identificadores                       \| P0        \|\
\| \`chrono\`             \| Fechas y tiempos                      \| P0        \|\
\| \`tracing\`            \| Logging estructurado                  \| P0        \|\
\| \`tracing-subscriber\` \| Configuración de logs                 \| P0        \|\
\| \`sqlx\`               \| Persistencia SQLite                   \| P0        \|\
\| \`calamine\`           \| Lectura de Excel                      \| P0        \|\
\| \`csv\`                \| Lectura y escritura CSV               \| P0        \|\
\| \`polars\`             \| Procesamiento DataFrame               \| P1        \|\
\| \`duckdb\`             \| Consultas analíticas                  \| P1        \|\
\| \`sha2\`               \| Hashes SHA-256                        \| P0        \|\
\| \`async-trait\`        \| Contratos asíncronos, si se requieren \| P0        \|\
\| \`validator\`          \| Validaciones de entrada               \| P0        \|\
\| \`tempfile\`           \| Archivos temporales                   \| P0        \|

No incorporaría Axum, DataFusion, PyO3, Redis ni PostgreSQL en las primeras etapas.

No son necesarios para alcanzar los objetivos iniciales.

\### \*\*4.2. Frontend\*\*

\| Dependencia     \| Función                  \|\
\| --------------- \| ------------------------ \|\
\| React           \| UI                       \|\
\| TypeScript      \| Tipado                   \|\
\| Vite            \| Desarrollo y build       \|\
\| React Router    \| Navegación               \|\
\| Zustand         \| Estado de interfaz       \|\
\| TanStack Query  \| Estado asíncrono y caché \|\
\| Tailwind CSS    \| Estilos                  \|\
\| Radix UI        \| Componentes accesibles   \|\
\| Apache ECharts  \| Visualizaciones          \|\
\| TanStack Table  \| Tablas de datos          \|\
\| Zod             \| Validación de contratos  \|\
\| React Hook Form \| Formularios              \|\
\| Lucide React    \| Iconografía              \|\
\| Vitest          \| Pruebas unitarias        \|\
\| Testing Library \| Pruebas de componentes   \|\
\| Playwright      \| Pruebas E2E              \|

\*\*Decisión adicional:\*\* no utilizar Redux inicialmente. Zustand es suficiente para el estado de interfaz y TanStack Query gestionará los datos asíncronos procedentes del backend.

\### \*\*4.3. Python\*\*

El worker será un entorno independiente, con dependencias controladas mediante \`pyproject.toml\`.

\| Dependencia  \| Función                              \|\
\| ------------ \| ------------------------------------ \|\
\| Python       \| Runtime                              \|\
\| pandas       \| Interoperabilidad y análisis         \|\
\| Polars       \| Operaciones DataFrame especializadas \|\
\| NumPy        \| Computación numérica                 \|\
\| SciPy        \| Estadística científica               \|\
\| Statsmodels  \| Estadística y econometría            \|\
\| Scikit-learn \| Machine Learning                     \|\
\| XGBoost      \| Gradient Boosting                    \|\
\| PyArrow      \| Intercambio Arrow                    \|\
\| Pydantic     \| Validación de mensajes               \|\
\| pytest       \| Pruebas                              \|

No instalaremos todas estas bibliotecas durante la Etapa 0. El entorno Python será incorporado cuando se implemente el primer caso de uso que realmente lo necesite.

\### \*\*4.4. Versionado de dependencias\*\*

No fijaría manualmente versiones antiguas basándome en ejemplos de tutoriales.

La política será:

\- Rust estable y toolchain fijado.\
\- Cargo.lock versionado.\
\- pnpm-lock.yaml versionado.\
\- Versiones de dependencias verificadas al incorporarlas.\
\- Actualizaciones controladas mediante PR.\
\- Dependencias directas mínimas.\
\- Features opcionales de Polars.\
\- Builds reproducibles.

Polars tiene API Lazy para optimizar operaciones y permitir planes de ejecución diferida; será el modo preferido para pipelines.&#x20;

\[image\](https://www.google.com/s2/favicons?domain=https://docs.pola.rs\\&sz=32)

Polars user guide+1



DuckDB dispone de cliente Rust con intercambio Arrow y carga mediante Appender.&#x20;

\[image\](https://www.google.com/s2/favicons?domain=https://duckdb.org\\&sz=32)

DuckDB+1



Para Excel utilizaremos Calamine: es Rust puro y admite formatos como XLS, XLSX, XLSB y ODS. Además, ofrece lectura progresiva para hojas XLSX y XLSB.&#x20;

\[image\](https://www.google.com/s2/favicons?domain=https://docs.rs\\&sz=32)

Rust+1



\# \*\*5. Contratos internos y comunicación\*\*

Esta sección define cómo se comunicarán los componentes. Es especialmente importante porque una arquitectura modular deja de ser modular cuando cada componente intercambia estructuras internas sin un contrato estable.

\## \*\*5.1. Tipos de identificadores\*\*

Se utilizarán UUID v7 para entidades persistentes.

Ejemplos:

\- \`ProjectId\`\
\- \`DatasetId\`\
\- \`DatasetVersionId\`\
\- \`JobId\`\
\- \`ProviderId\`\
\- \`SourceId\`

Los identificadores deberán tener tipos propios en Rust, evitando intercambiar accidentalmente identificadores de entidades diferentes.

\`\`\`\
use serde::{Deserialize, Serialize};\
use uuid::Uuid;

/// Identifies a project throughout the application.\
\#\[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)\]\
\#\[serde(transparent)\]\
pub struct ProjectId(pub Uuid);

/// Identifies a dataset throughout the application.\
\#\[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)\]\
\#\[serde(transparent)\]\
pub struct DatasetId(pub Uuid);\
\`\`\`

Se centralizará la generación de UUID en \`shared/ids.rs\`.

\## \*\*5.2. Contrato de Project\*\*

Un proyecto representa un espacio de trabajo.

\`\`\`\
use chrono::{DateTime, Utc};\
use serde::{Deserialize, Serialize};

/// Represents a user's analytical workspace.\
\#\[derive(Debug, Clone, Serialize, Deserialize)\]\
pub struct Project {\
&#32;&#32;&#32;&#32;pub id: ProjectId,\
&#32;&#32;&#32;&#32;pub name: String,\
&#32;&#32;&#32;&#32;pub description: Option\<String\>,\
&#32;&#32;&#32;&#32;pub created\_at: DateTime\<Utc\>,\
&#32;&#32;&#32;&#32;pub updated\_at: DateTime\<Utc\>,\
}\
\`\`\`

Operaciones:

\`\`\`\
pub trait ProjectRepository: Send + Sync {\
&#32;&#32;&#32;&#32;fn create(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;project: Project,\
&#32;&#32;&#32;&#32;) -\> impl std::future::Future\<Output = Result\<Project, DomainError\>\> + Send;

&#32;&#32;&#32;&#32;fn get(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;id: ProjectId,\
&#32;&#32;&#32;&#32;) -\> impl std::future::Future\<Output = Result\<Option\<Project\>, DomainError\>\> + Send;

&#32;&#32;&#32;&#32;fn list(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;) -\> impl std::future::Future\<Output = Result\<Vec\<Project\>, DomainError\>\> + Send;

&#32;&#32;&#32;&#32;fn delete(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;id: ProjectId,\
&#32;&#32;&#32;&#32;) -\> impl std::future::Future\<Output = Result\<(), DomainError\>\> + Send;\
}\
\`\`\`

El contrato representa la intención de persistencia. Su implementación SQLite estará en Infrastructure.

Para simplificar la compatibilidad con traits asíncronos y objetos dinámicos, se puede utilizar \`async\_trait\` en los contratos que necesiten \`dyn Trait\`.

\## \*\*5.3. Contrato de Dataset\*\*

El dataset no almacenará millones de registros como una colección de estructuras Rust.

Almacenará referencias a recursos persistentes.

\`\`\`\
/// Represents a logical dataset in a project.\
\#\[derive(Debug, Clone, Serialize, Deserialize)\]\
pub struct Dataset {\
&#32;&#32;&#32;&#32;pub id: DatasetId,\
&#32;&#32;&#32;&#32;pub project\_id: ProjectId,\
&#32;&#32;&#32;&#32;pub name: String,\
&#32;&#32;&#32;&#32;pub description: Option\<String\>,\
&#32;&#32;&#32;&#32;pub row\_count: Option\<u64\>,\
&#32;&#32;&#32;&#32;pub column\_count: u32,\
&#32;&#32;&#32;&#32;pub schema\_hash: String,\
&#32;&#32;&#32;&#32;pub storage\_uri: String,\
&#32;&#32;&#32;&#32;pub created\_at: chrono::DateTime\<chrono::Utc\>,\
}\
\`\`\`

Un dataset tendrá tres conceptos independientes:

\| Concepto        \| Responsabilidad                \|\
\| --------------- \| ------------------------------ \|\
\| Dataset         \| Identidad lógica.              \|\
\| Dataset Version \| Estado concreto de los datos.  \|\
\| Dataset Storage \| Ubicación física de los datos. \|

Esto permite que el usuario transforme un dataset sin destruir su fuente original.

\## \*\*5.4. Contrato de Data Source\*\*

Las fuentes de datos deberán ser independientes del formato.

\`\`\`\
/// Describes the origin of an imported dataset.\
\#\[derive(Debug, Clone, serde::Serialize, serde::Deserialize)\]\
pub struct DataSource {\
&#32;&#32;&#32;&#32;pub id: SourceId,\
&#32;&#32;&#32;&#32;pub source\_type: String,\
&#32;&#32;&#32;&#32;pub original\_name: String,\
&#32;&#32;&#32;&#32;pub original\_path: Option\<String\>,\
&#32;&#32;&#32;&#32;pub imported\_at: chrono::DateTime\<chrono::Utc\>,\
&#32;&#32;&#32;&#32;pub content\_hash: Option\<String\>,\
}\
\`\`\`

Tipos iniciales:

\- \`local.csv\`\
\- \`local.xlsx\`\
\- \`local.json\`\
\- \`local.parquet\`

En el futuro:

\- \`database.postgresql\`\
\- \`database.mysql\`\
\- \`database.oracle\`\
\- \`api.rest\`\
\- \`cloud.s3\`

El dominio no dependerá de estos formatos concretos.

\## \*\*5.5. Contrato de importación\*\*

La importación se ejecutará mediante un caso de uso.

\`\`\`\
/// Defines the parameters required to import a file.\
\#\[derive(Debug, Clone, serde::Serialize, serde::Deserialize)\]\
pub struct ImportDatasetRequest {\
&#32;&#32;&#32;&#32;pub project\_id: ProjectId,\
&#32;&#32;&#32;&#32;pub file\_path: String,\
&#32;&#32;&#32;&#32;pub dataset\_name: Option\<String\>,\
&#32;&#32;&#32;&#32;pub sheet\_name: Option\<String\>,\
&#32;&#32;&#32;&#32;pub has\_header: bool,\
&#32;&#32;&#32;&#32;pub delimiter: Option\<char\>,\
&#32;&#32;&#32;&#32;pub encoding: Option\<String\>,\
}\
\`\`\`

Resultado:

\`\`\`\
/// Returns the resources generated by an import operation.\
\#\[derive(Debug, Clone, serde::Serialize, serde::Deserialize)\]\
pub struct ImportDatasetResult {\
&#32;&#32;&#32;&#32;pub dataset\_id: DatasetId,\
&#32;&#32;&#32;&#32;pub source\_id: SourceId,\
&#32;&#32;&#32;&#32;pub job\_id: JobId,\
}\
\`\`\`

La respuesta inicial no necesita incluir los datos. El resultado se consulta a través del identificador del Job.

\## \*\*5.6. Contrato de ejecución de Jobs\*\*

Toda operación potencialmente pesada tendrá un Job.

\`\`\`\
/// Represents the lifecycle state of a background operation.\
\#\[derive(Debug, Clone, serde::Serialize, serde::Deserialize)\]\
\#\[serde(rename\_all = "snake\_case")\]\
pub enum JobStatus {\
&#32;&#32;&#32;&#32;Pending,\
&#32;&#32;&#32;&#32;Running,\
&#32;&#32;&#32;&#32;Completed,\
&#32;&#32;&#32;&#32;Failed,\
&#32;&#32;&#32;&#32;Cancelled,\
}\
\`\`\`

\`\`\`\
/// Provides information about a background operation.\
\#\[derive(Debug, Clone, serde::Serialize, serde::Deserialize)\]\
pub struct Job {\
&#32;&#32;&#32;&#32;pub id: JobId,\
&#32;&#32;&#32;&#32;pub project\_id: ProjectId,\
&#32;&#32;&#32;&#32;pub operation: String,\
&#32;&#32;&#32;&#32;pub status: JobStatus,\
&#32;&#32;&#32;&#32;pub progress: Option\<f32\>,\
&#32;&#32;&#32;&#32;pub message: Option\<String\>,\
}\
\`\`\`

Reglas:

\- El progreso estará comprendido entre 0 y 1.\
\- Los trabajos tendrán fecha de inicio y finalización.\
\- Los trabajos cancelados no podrán continuar ejecutándose silenciosamente.\
\- Los errores tendrán códigos identificables.\
\- El resultado se almacenará como un recurso persistente o temporal controlado.\
\- Los Jobs serán recuperables cuando su tipo de operación lo permita.

\## \*\*5.7. Contrato de errores\*\*

No se deben devolver errores técnicos directamente al frontend.

Se normalizarán mediante códigos estables.

\| Código                \| Significado              \|\
\| --------------------- \| ------------------------ \|\
\| \`PROJECT\_NOT\_FOUND\`   \| Proyecto inexistente.    \|\
\| \`DATASET\_NOT\_FOUND\`   \| Dataset inexistente.     \|\
\| \`INVALID\_FILE\_FORMAT\` \| Formato no soportado.    \|\
\| \`FILE\_ACCESS\_DENIED\`  \| Acceso denegado.         \|\
\| \`IMPORT\_FAILED\`       \| Error de importación.    \|\
\| \`SCHEMA\_INVALID\`      \| Esquema inválido.        \|\
\| \`STORAGE\_ERROR\`       \| Error de almacenamiento. \|\
\| \`JOB\_NOT\_FOUND\`       \| Job inexistente.         \|\
\| \`JOB\_CANCELLED\`       \| Operación cancelada.     \|\
\| \`INTERNAL\_ERROR\`      \| Error interno.           \|

Formato de respuesta:

\`\`\`\
{\
  "code": "INVALID\_FILE\_FORMAT",\
  "message": "The selected file format is not supported.",\
  "details": {\
&#32;&#32;&#32;&#32;"extension": ".unknown"\
  },\
  "trace\_id": "019..."\
}\
\`\`\`

Los detalles internos, rutas privadas, credenciales y backtraces nunca se expondrán directamente al frontend.

\## \*\*6. Contratos de comunicación Tauri\*\*

Tauri utilizará Commands para solicitar operaciones y Events para informar acontecimientos.

Su arquitectura permite comunicar un frontend basado en WebView con funcionalidades implementadas en Rust.&#x20;

\[image\](https://www.google.com/s2/favicons?domain=https://v2.tauri.app\\&sz=32)

Tauri+1



\### \*\*6.1. Commands iniciales\*\*

\| Command           \| Parámetros               \| Respuesta                     \|\
\| ----------------- \| ------------------------ \| ----------------------------- \|\
\| \`app\_get\_info\`    \| Ninguno                  \| Información de la aplicación. \|\
\| \`project\_create\`  \| \`CreateProjectRequest\`   \| Project.                      \|\
\| \`project\_list\`    \| Ninguno                  \| Lista de proyectos.           \|\
\| \`project\_get\`     \| \`project\_id\`             \| Project.                      \|\
\| \`project\_delete\`  \| \`project\_id\`             \| Confirmación.                 \|\
\| \`dataset\_import\`  \| \`ImportDatasetRequest\`   \| Job y referencias.            \|\
\| \`dataset\_list\`    \| \`project\_id\`             \| Lista de datasets.            \|\
\| \`dataset\_get\`     \| \`dataset\_id\`             \| Dataset.                      \|\
\| \`dataset\_preview\` \| \`dataset\_id\`, paginación \| Filas de vista previa.        \|\
\| \`job\_get\`         \| \`job\_id\`                 \| Estado del Job.               \|\
\| \`job\_cancel\`      \| \`job\_id\`                 \| Confirmación.                 \|

\### \*\*6.2. Events\*\*

Los eventos permitirán mantener actualizada la interfaz.

\| Evento            \| Descripción             \|\
\| ----------------- \| ----------------------- \|\
\| \`job:started\`     \| Comienza una operación. \|\
\| \`job:progress\`    \| Cambia el progreso.     \|\
\| \`job:completed\`   \| Termina correctamente.  \|\
\| \`job:failed\`      \| Termina con error.      \|\
\| \`job:cancelled\`   \| Se cancela.             \|\
\| \`dataset:created\` \| Se crea un dataset.     \|\
\| \`project:updated\` \| Cambia un proyecto.     \|

Los eventos no serán el mecanismo principal de persistencia. Si la aplicación se cierra, el estado del trabajo deberá poder recuperarse desde almacenamiento.

\### \*\*6.3. Regla de transferencia de datos\*\*

Regla crítica

Nunca se enviarán datasets completos mediante IPC JSON.

El mecanismo será:

\| Información               \| Transporte                                      \|\
\| ------------------------- \| ----------------------------------------------- \|\
\| Metadatos                 \| JSON / IPC                                      \|\
\| Configuración             \| JSON / IPC                                      \|\
\| Vista previa              \| JSON paginado                                   \|\
\| Progreso                  \| Tauri Events                                    \|\
\| Dataset completo          \| Archivo Parquet                                 \|\
\| Intercambio entre motores \| Arrow IPC                                       \|\
\| Python                    \| Proceso independiente y referencias de archivos \|

Esta decisión evita que el frontend se convierta en un cuello de botella.

\# \*\*7. Arquitectura del Python Worker\*\*

El Python Worker será independiente del proceso principal.

No se utilizará PyO3 como mecanismo inicial de integración.

\### \*\*7.1. Funcionamiento\*\*

\\#chatgpt-mermaid-\\\_r\_4gr\\\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(237, 237, 237);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .error-icon{fill:rgb(48, 48, 48);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .error-text{fill:rgb(237, 237, 237);stroke:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .marker.cross{stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4gr\\\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ p{margin:0;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .cluster-label text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .cluster-label span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .label text,#chatgpt-mermaid-\\\_r\_4gr\\\_ span{fill:rgb(237, 237, 237);color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node path{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .rough-node .label text,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node .label text,#chatgpt-mermaid-\\\_r\_4gr\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4gr\\\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .rough-node .label,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node .label,#chatgpt-mermaid-\\\_r\_4gr\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4gr\\\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .root .anchor path{fill:rgb(175, 175, 175)!important;stroke-width:0;stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .arrowheadPath{fill:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgePath .path{stroke:rgb(175, 175, 175);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .flowchart-link{stroke:rgb(175, 175, 175);fill:none;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgeLabel{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgeLabel p{background-color:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgeLabel rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .labelBkg{background-color:rgba(0, 0, 0, 0.5);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .cluster rect{fill:rgb(48, 48, 48);stroke:rgba(255, 255, 255, 0.15);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .cluster text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .cluster span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(48, 48, 48);border:1px solid rgba(255, 255, 255, 0.15);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4gr\\\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .icon-shape,#chatgpt-mermaid-\\\_r\_4gr\\\_ .image-shape{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .icon-shape p,#chatgpt-mermaid-\\\_r\_4gr\\\_ .image-shape p{background-color:rgb(0, 0, 0);padding:2px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .icon-shape .label rect,#chatgpt-mermaid-\\\_r\_4gr\\\_ .image-shape .label rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node rect,#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].cluster rect,#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node polygon{stroke:url(#chatgpt-mermaid-\\\_r\_4gr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node path{stroke:url(#chatgpt-mermaid-\\\_r\_4gr\\\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node circle{stroke:url(#chatgpt-mermaid-\\\_r\_4gr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].icon-shape .icon{fill:url(#chatgpt-mermaid-\\\_r\_4gr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4gr\\\_ \[data-look="neo"\].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\\\_r\_4gr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node tspan\[font-weight="normal"\],#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgeLabels tspan\[font-weight="normal"\]{font-weight:600;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4gr\\\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .edgePaths .flowchart-link{stroke:rgb(175, 175, 175);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\\\_r\_4gr\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4gr\\\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Rust ApplicationWorker ManagerLaunch Python ProcessWorker HandshakeSend Job RequestValidate InputExecute AnalysisWrite Arrow / Parquet ResultReturn Result ReferenceRust validates resultPersist result metadata

\### \*\*7.2. Comunicación\*\*

Utilizaremos inicialmente:

\- \`stdin\`: solicitudes.\
\- \`stdout\`: respuestas estructuradas.\
\- \`stderr\`: logs.\
\- Parquet: intercambio de datasets.\
\- Archivos JSON: configuración y metadatos.

Se utilizará NDJSON con un identificador de mensaje y versión de protocolo.

Ejemplo de solicitud:

\`\`\`\
{\
  "protocol\_version": "1.0",\
  "request\_id": "019...",\
  "operation": "statistics.describe",\
  "input": {\
&#32;&#32;&#32;&#32;"dataset\_uri": "file:///project/datasets/sales.parquet"\
  },\
  "parameters": {\
&#32;&#32;&#32;&#32;"include\_quantiles": true\
  }\
}\
\`\`\`

Respuesta:

\`\`\`\
{\
  "protocol\_version": "1.0",\
  "request\_id": "019...",\
  "status": "completed",\
  "result": {\
&#32;&#32;&#32;&#32;"result\_uri": "file:///project/analyses/result.parquet",\
&#32;&#32;&#32;&#32;"metadata\_uri": "file:///project/analyses/result.json"\
  }\
}\
\`\`\`

\### \*\*7.3. Seguridad del worker\*\*

\- Ejecutar bajo demanda.\
\- No otorgar acceso indiscriminado a archivos.\
\- Limitar tiempo de ejecución.\
\- Controlar consumo de memoria.\
\- Validar rutas de entrada y salida.\
\- No ejecutar código arbitrario recibido de proveedores externos.\
\- Separar stdout de stderr.\
\- Permitir terminación forzada.\
\- Verificar versiones y dependencias.

En Windows se deberá estudiar el uso de Job Objects para controlar procesos auxiliares. La implementación del aislamiento será gradual; un proceso independiente no equivale por sí solo a un sandbox de seguridad.

\# \*\*8. Sistema de almacenamiento definitivo\*\*

\## \*\*8.1. Directorio de datos de la aplicación\*\*

Se utilizará el directorio de datos de usuario proporcionado por Tauri y el sistema operativo.

Estructura conceptual:

\`\`\`\
DataPlatform/\
│\
├── app/\
│   ├── metadata.db\
│   ├── config/\
│   ├── logs/\
│   └── cache/\
│\
├── projects/\
│   ├── project-uuid/\
│   │   ├── project.json\
│   │   ├── sources/\
│   │   ├── datasets/\
│   │   ├── transformations/\
│   │   ├── analyses/\
│   │   ├── visualizations/\
│   │   ├── reports/\
│   │   └── temporary/\
│\
└── runtimes/\
&#32;&#32;&#32;&#32;└── python/\
\`\`\`

\## \*\*8.2. SQLite\*\*

SQLite será el repositorio principal de metadatos.

Tablas iniciales:

\| Tabla               \| Función                 \|\
\| ------------------- \| ----------------------- \|\
\| \`projects\`          \| Proyectos.              \|\
\| \`data\_sources\`      \| Fuentes originales.     \|\
\| \`datasets\`          \| Identidad de datasets.  \|\
\| \`dataset\_versions\`  \| Versiones.              \|\
\| \`jobs\`              \| Trabajos.               \|\
\| \`job\_events\`        \| Historial de trabajos.  \|\
\| \`app\_settings\`      \| Configuración.          \|\
\| \`schema\_migrations\` \| Control de migraciones. \|

\### \*\*Decisiones adicionales\*\*

\- Claves UUID.\
\- Foreign keys habilitadas.\
\- WAL para concurrencia local controlada.\
\- Migraciones versionadas.\
\- Transacciones para operaciones críticas.\
\- Índices en claves foráneas y campos de búsqueda.\
\- Escrituras atómicas cuando se actualicen archivos y metadatos.

No guardaremos los datasets como BLOB dentro de SQLite.

\## \*\*8.3. Dataset storage\*\*

Los archivos procesados se almacenarán en Parquet.

La plataforma conservará:

\- Identificador del dataset.\
\- Versión.\
\- Hash.\
\- Esquema.\
\- Número de filas.\
\- Ubicación.\
\- Motor que lo produjo.\
\- Fecha de generación.

Los archivos originales no se modificarán durante la importación.

\# \*\*9. Decisiones ADR — Architecture Decision Records\*\*

Las decisiones arquitectónicas se documentarán individualmente para que puedan revisarse y modificarse justificadamente.

Los siguientes ADR quedan establecidos como baseline.

\| ADR     \| Decisión                                        \| Estado   \|\
\| ------- \| ----------------------------------------------- \| -------- \|\
\| ADR-001 \| Tauri 2 como runtime desktop                    \| Aceptada \|\
\| ADR-002 \| React + TypeScript como frontend                \| Aceptada \|\
\| ADR-003 \| Modular Monolith                                \| Aceptada \|\
\| ADR-004 \| Hexagonal Architecture                          \| Aceptada \|\
\| ADR-005 \| Rust como núcleo principal                      \| Aceptada \|\
\| ADR-006 \| Polars como motor DataFrame                     \| Aceptada \|\
\| ADR-007 \| Polars SQL como motor SQL (antes DuckDB)       \| Revisada \|\
\| ADR-008 \| SQLite como metastore                           \| Aceptada \|\
\| ADR-009 \| Parquet como almacenamiento analítico           \| Aceptada \|\
\| ADR-010 \| Arrow como intercambio columnar                 \| Aceptada \|\
\| ADR-011 \| Python Worker independiente                     \| Aceptada \|\
\| ADR-012 \| Jobs para tareas largas                         \| Aceptada \|\
\| ADR-013 \| Provider Registry                               \| Aceptada \|\
\| ADR-014 \| Plugins seguros y extensibles                   \| Aceptada \|\
\| ADR-015 \| IPC con contratos tipados                       \| Aceptada \|\
\| ADR-016 \| Local-first y funcionamiento offline            \| Aceptada \|\
\| ADR-017 \| Versionado de datasets                          \| Aceptada \|\
\| ADR-018 \| Distribución personal y comercial               \| Aceptada \|\
\| ADR-019 \| No usar microservicios inicialmente             \| Aceptada \|\
\| ADR-020 \| No transportar datasets completos mediante JSON \| Aceptada \|

\## \*\*9.1. ADR-001 — Tauri 2\*\*

\*\*Contexto:\*\* necesitamos una aplicación de escritorio que utilice Rust y una interfaz moderna.

\*\*Alternativas:\*\*

\- Electron.\
\- Tauri 2.\
\- Aplicación nativa completamente Rust.

\*\*Decisión:\*\* Tauri 2.

\*\*Justificación:\*\*

\- Integración con Rust.\
\- Menor sobrecarga de runtime que distribuir Chromium completo.\
\- Acceso a funcionalidades nativas.\
\- Ecosistema de plugins.\
\- Compatible con React.

\*\*Consecuencia:\*\* se deberán validar las diferencias entre WebView2, WebKit y WebKitGTK en las plataformas soportadas.

\## \*\*9.2. ADR-003 — Modular Monolith\*\*

\*\*Contexto:\*\* la aplicación inicialmente se ejecutará en un único equipo.

\*\*Alternativas:\*\*

\- Microservicios.\
\- Modular Monolith.\
\- Arquitectura serverless.

\*\*Decisión:\*\* Modular Monolith.

\*\*Justificación:\*\* menor complejidad operacional y despliegue más sencillo.

\*\*Consecuencia:\*\* los límites de los módulos deberán probarse mediante reglas de dependencias y revisiones de arquitectura.

\## \*\*9.3. ADR-007 — DuckDB y Polars\*\*

\*\*Contexto:\*\* necesitamos operaciones DataFrame y consultas SQL.

\*\*Decisión:\*\*

\- Polars para transformaciones.\
\- Polars SQL (\`SQLContext\`) para SQL analítico.

\*\*Justificación:\*\* Polars ya es el motor del proyecto. Polars SQL cubre SELECT, JOIN, GROUP BY, CTE y funciones de ventana. El crate de DuckDB compila C++: el build de CI es más lento y el instalador crece entre 20 y 30 MB.

\*\*Revisión (Etapa 5):\*\* la decisión original era DuckDB. El usuario eligió Polars SQL. DuckDB vuelve a evaluarse si una consulta necesaria no funciona en Polars SQL.

\*\*Consecuencia:\*\* los resultados deberán interoperar mediante archivos Parquet y Arrow cuando sea viable. No se crearán conversiones innecesarias entre DataFrames.

\## \*\*9.4. ADR-011 — Python Worker\*\*

\*\*Contexto:\*\* Python tiene un ecosistema científico amplio, pero no queremos que controle el ciclo de vida del programa.

\*\*Alternativas:\*\*

\- PyO3 embebido.\
\- Worker independiente.\
\- No incorporar Python.

\*\*Decisión:\*\* Worker independiente.

\*\*Justificación:\*\*

\- Aislamiento de fallos.\
\- Dependencias separadas.\
\- Posibilidad de reinicio.\
\- Gestión de entornos.\
\- Mejor control del consumo de recursos.

\*\*Consecuencia:\*\* necesitaremos un protocolo de comunicación versionado.

\## \*\*9.5. ADR-018 — Distribución comercial\*\*

\*\*Contexto:\*\* el producto empieza como herramienta personal, pero puede convertirse en un producto comercial.

\*\*Decisión:\*\* arquitectura comercial desde el comienzo.

\*\*Consecuencias:\*\*

\- Licencias compatibles con distribución.\
\- Inventario SBOM.\
\- Gestión de actualizaciones.\
\- Almacenamiento seguro de credenciales.\
\- Permisos de plugins.\
\- Separación entre funcionalidades locales y servicios comerciales.\
\- No incorporar código GPL u otras licencias incompatibles sin una revisión expresa de su impacto.

\# \*\*10. Etapa 0 — Foundation\*\*

Primera fase de implementación

\*\*Objetivo:\*\* construir una base técnica compilable, organizada, verificable y preparada para desarrollar los módulos posteriores.

Duración orientativa: 1–2 semanas.

Al finalizar esta etapa tendremos una aplicación desktop funcional, aunque todavía no contará con procesamiento analítico.

\## \*\*10.1. Entregables\*\*

\| ID    \| Entregable     \| Resultado                          \|\
\| ----- \| -------------- \| ---------------------------------- \|\
\| F0-01 \| Monorepo       \| Estructura de repositorios.        \|\
\| F0-02 \| Rust Workspace \| Crates configurados.               \|\
\| F0-03 \| Tauri 2        \| Aplicación desktop ejecutable.     \|\
\| F0-04 \| React          \| Frontend operativo.                \|\
\| F0-05 \| Design System  \| Componentes base.                  \|\
\| F0-06 \| IPC            \| Comunicación tipada inicial.       \|\
\| F0-07 \| Logging        \| Registro estructurado.             \|\
\| F0-08 \| Error Handling \| Errores normalizados.              \|\
\| F0-09 \| CI/CD          \| Compilación y pruebas automáticas. \|\
\| F0-10 \| Documentation  \| ADR y guías iniciales.             \|

\## \*\*10.2. Configuración del entorno\*\*

Stack de desarrollo:

\- Windows 10/11 x64.\
\- Rust stable.\
\- Cargo.\
\- Node.js LTS.\
\- pnpm.\
\- React.\
\- TypeScript.\
\- Tauri CLI 2.\
\- Visual Studio Build Tools.\
\- WebView2.\
\- Git.\
\- VS Code o IntelliJ IDEA.

Como trabajarás con Windows, conviene realizar el desarrollo y la compilación inicial de Tauri desde Windows nativo, evitando mezclar toolchains de Windows y WSL.

\### \*\*Verificación inicial\*\*

\`\`\`\
rustc --version\
cargo --version\
rustup show\
node --version\
pnpm --version\
git --version\
\`\`\`

También deberá verificarse:

\`\`\`\
rustup target list --installed\
\`\`\`

El target inicial será \`x86\_64-pc-windows-msvc\`.

\## \*\*10.3. Creación del monorepo\*\*

Primero crearemos la aplicación Tauri utilizando el template React + TypeScript.

\`\`\`\
pnpm create tauri-app\
\`\`\`

Configuración recomendada:

\- Project name: \`data-platform\`\
\- Package manager: \`pnpm\`\
\- UI template: React\
\- Language: TypeScript\
\- Package name: \`data-platform-desktop\`

Después organizaremos el proyecto conforme a la estructura establecida.

\### \*\*Cargo Workspace\*\*

Archivo raíz \`Cargo.toml\`:

\`\`\`

\[workspace\]\
resolver = "2"\
members = \[\
&#32;&#32;&#32;&#32;"apps/desktop/src-tauri",\
&#32;&#32;&#32;&#32;"crates/domain",\
&#32;&#32;&#32;&#32;"crates/application",\
&#32;&#32;&#32;&#32;"crates/core",\
&#32;&#32;&#32;&#32;"crates/infrastructure",\
&#32;&#32;&#32;&#32;"crates/storage",\
&#32;&#32;&#32;&#32;"crates/shared",\
\]

\[workspace.package\]\
version = "0.1.0"\
edition = "2024"\
license = "Proprietary"\
rust-version = "1.85"

\[workspace.dependencies\]\
serde = { version = "1", features = \["derive"\] }\
serde\_json = "1"\
thiserror = "2"\
anyhow = "1"\
uuid = { version = "1", features = \["v7", "serde"\] }\
chrono = { version = "0.4", features = \["serde"\] }\
tokio = { version = "1", features = \["full"\] }\
tracing = "0.1"\
tracing-subscriber = { version = "0.3", features = \["env-filter", "fmt"\] }

\`\`\`

La versión mínima de Rust deberá verificarse contra las versiones efectivamente seleccionadas de Tauri, Polars y DuckDB antes de fijarla definitivamente. El ejemplo es un baseline, no un bloqueo de versiones de producción.

\### \*\*Configuración de crates\*\*

Cada crate tendrá su propio \`Cargo.toml\`.

Por ejemplo, \`crates/domain/Cargo.toml\`:

\`\`\`\
\[package\]\
name = "data-domain"\
version.workspace = true\
edition.workspace = true\
license.workspace = true

\[dependencies\]\
serde.workspace = true\
serde\_json.workspace = true\
uuid.workspace = true\
chrono.workspace = true\
thiserror.workspace = true\
\`\`\`

\`crates/application/Cargo.toml\`:

\`\`\`\
\[package\]\
name = "data-application"\
version.workspace = true\
edition.workspace = true\
license.workspace = true

\[dependencies\]\
data-domain = { path = "../domain" }\
data-shared = { path = "../shared" }\
serde.workspace = true\
thiserror.workspace = true\
tokio.workspace = true\
tracing.workspace = true\
\`\`\`

La aplicación Tauri tendrá acceso a las implementaciones de infraestructura, pero Domain no conocerá Tauri.

\## \*\*10.4. Configuración frontend\*\*

Dependencias principales:

\`\`\`\
pnpm add react-router zustand @tanstack/react-query\
pnpm add @tanstack/react-table zod\
pnpm add lucide-react echarts echarts-for-react\
pnpm add react-hook-form @hookform/resolvers\
pnpm add @tauri-apps/api\
\`\`\`

Dependencias de desarrollo:

\`\`\`\
pnpm add -D typescript vite\
pnpm add -D vitest @testing-library/react\
pnpm add -D @testing-library/jest-dom jsdom\
pnpm add -D playwright\
pnpm add -D eslint prettier\
\`\`\`

Tailwind y Radix se incorporarán mediante su configuración y componentes específicos.

No instalaría una biblioteca de componentes visuales enorme desde el inicio. Construiremos un sistema visual propio sobre componentes accesibles.

\## \*\*10.5. Configuración de la aplicación Tauri\*\*

La aplicación tendrá tres responsabilidades:

1\. Inicializar el runtime.\
2\. Registrar los comandos.\
3\. Construir y conectar las dependencias del sistema.

El archivo principal de inicialización deberá ser pequeño.

Ejemplo conceptual de \`lib.rs\`:

\`\`\`\
\#\[cfg\_attr(mobile, tauri::mobile\_entry\_point)\]\
pub fn run() {\
&#32;&#32;&#32;&#32;tauri::Builder::default()\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;.invoke\_handler(tauri::generate\_handler!\[\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;commands::app::app\_get\_info\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;\])\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;.run(tauri::generate\_context!())\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;.expect("Failed to start application");\
}\
\`\`\`

El comando \`app\_get\_info\` será el primer endpoint IPC.

La configuración de seguridad de Tauri deberá:

\- Definir capabilities explícitas.\
\- Evitar permisos globales innecesarios.\
\- No habilitar acceso arbitrario al filesystem desde JavaScript.\
\- Mantener una política de navegación restrictiva.\
\- Separar los permisos de ventanas cuando se incorporen más vistas.

\## \*\*10.6. Sistema de errores y logging\*\*

Los errores internos tendrán contexto y trazabilidad.

Se utilizará:

\- \`thiserror\` para errores de dominio y aplicación.\
\- \`anyhow\` en límites internos donde resulte conveniente.\
\- \`tracing\` para eventos y diagnóstico.\
\- \`tracing-subscriber\` para salida y filtrado.

No se utilizará \`println!\` como sistema de logging de producción.

Los logs deberán incluir:

\- Timestamp.\
\- Nivel.\
\- Módulo.\
\- Job ID cuando corresponda.\
\- Trace ID.\
\- Mensaje.

Las credenciales y los datos personales deberán redactarse antes de escribir registros.

\## \*\*10.7. CI inicial\*\*

GitHub Actions deberá ejecutar:

\*\*Backend\*\*

\- \`cargo fmt --check\`\
\- \`cargo check --workspace\`\
\- \`cargo clippy --workspace\`\
\- \`cargo test --workspace\`

\*\*Frontend\*\*

\- TypeScript typecheck.\
\- ESLint.\
\- Vitest.\
\- Build.

\*\*Seguridad y dependencias\*\*

\- \`cargo deny check\`.\
\- Auditoría de dependencias.\
\- Validación de archivos de bloqueo.

No es necesario publicar releases en esta etapa.

\## \*\*10.8. Criterios de aceptación de la Etapa 0\*\*

\## \*\*Definition of Done — Foundation\*\*

Todos los criterios son obligatorios.

\*\*Progreso\*\*

\# \*\*0/12\*\*

El repositorio compila desde un checkout limpio.

Cargo Workspace reconoce todos los crates.

pnpm instala las dependencias utilizando el lockfile.

La aplicación abre una ventana desktop.

React renderiza la interfaz inicial.

Rust devuelve información de la aplicación a React mediante IPC.

Los errores de IPC tienen una estructura normalizada.

Los logs se generan correctamente.

Las pruebas unitarias se ejecutan automáticamente.

GitHub Actions valida backend y frontend.

Los ADR iniciales están documentados.

No existen dependencias circulares entre crates.

\# \*\*11. Etapa 1 — Workspace & Data Foundation\*\*

Segunda fase de implementación

\*\*Objetivo:\*\* permitir que el usuario cree proyectos, importe archivos, registre datasets y consulte sus metadatos.

Esta etapa debe producir el primer flujo de trabajo real de la aplicación.

Duración orientativa: 2–4 semanas.

\## \*\*11.1. Alcance\*\*

Se implementarán cinco módulos:

1\. Project Management.\
2\. Local Storage.\
3\. Dataset Management.\
4\. Data Import.\
5\. Job Management básico.

No incorporaremos todavía Machine Learning, IA, dashboards ni estadísticas avanzadas.

\## \*\*11.2. Módulo Project Management\*\*

\### \*\*Funcionalidades\*\*

\| ID     \| Funcionalidad                                        \|\
\| ------ \| ---------------------------------------------------- \|\
\| PR-001 \| Crear proyecto.                                      \|\
\| PR-002 \| Listar proyectos.                                    \|\
\| PR-003 \| Consultar proyecto.                                  \|\
\| PR-004 \| Editar nombre y descripción.                         \|\
\| PR-005 \| Eliminar proyecto.                                   \|\
\| PR-006 \| Abrir proyecto.                                      \|\
\| PR-007 \| Mantener fechas de creación y modificación.          \|\
\| PR-008 \| Validar nombres.                                     \|\
\| PR-009 \| Detectar referencias dependientes antes de eliminar. \|

\### \*\*Flujo\*\*

\\#chatgpt-mermaid-\\\_r\_4ja\\\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(237, 237, 237);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .error-icon{fill:rgb(48, 48, 48);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .error-text{fill:rgb(237, 237, 237);stroke:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .marker.cross{stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4ja\\\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ p{margin:0;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .cluster-label text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .cluster-label span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .label text,#chatgpt-mermaid-\\\_r\_4ja\\\_ span{fill:rgb(237, 237, 237);color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node path{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .rough-node .label text,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node .label text,#chatgpt-mermaid-\\\_r\_4ja\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4ja\\\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .rough-node .label,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node .label,#chatgpt-mermaid-\\\_r\_4ja\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4ja\\\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .root .anchor path{fill:rgb(175, 175, 175)!important;stroke-width:0;stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .arrowheadPath{fill:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgePath .path{stroke:rgb(175, 175, 175);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .flowchart-link{stroke:rgb(175, 175, 175);fill:none;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgeLabel{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgeLabel p{background-color:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgeLabel rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .labelBkg{background-color:rgba(0, 0, 0, 0.5);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .cluster rect{fill:rgb(48, 48, 48);stroke:rgba(255, 255, 255, 0.15);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .cluster text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .cluster span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(48, 48, 48);border:1px solid rgba(255, 255, 255, 0.15);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4ja\\\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .icon-shape,#chatgpt-mermaid-\\\_r\_4ja\\\_ .image-shape{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .icon-shape p,#chatgpt-mermaid-\\\_r\_4ja\\\_ .image-shape p{background-color:rgb(0, 0, 0);padding:2px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .icon-shape .label rect,#chatgpt-mermaid-\\\_r\_4ja\\\_ .image-shape .label rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node rect,#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].cluster rect,#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node polygon{stroke:url(#chatgpt-mermaid-\\\_r\_4ja\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node path{stroke:url(#chatgpt-mermaid-\\\_r\_4ja\\\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node circle{stroke:url(#chatgpt-mermaid-\\\_r\_4ja\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].icon-shape .icon{fill:url(#chatgpt-mermaid-\\\_r\_4ja\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4ja\\\_ \[data-look="neo"\].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\\\_r\_4ja\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node tspan\[font-weight="normal"\],#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgeLabels tspan\[font-weight="normal"\]{font-weight:600;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4ja\\\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .edgePaths .flowchart-link{stroke:rgb(175, 175, 175);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\\\_r\_4ja\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4ja\\\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}HomeCreate projectValidate inputValid?Show validation errorGenerate Project IDCreate project directoryInsert project in SQLiteOpen project workspaceNoYes

La creación deberá ser transaccional desde la perspectiva del usuario. Si falla la creación del directorio o la persistencia, se deberá realizar compensación y evitar proyectos parcialmente creados.

\## \*\*11.3. Módulo Local Storage\*\*

Se implementará un servicio responsable de:

\- Resolver rutas de datos.\
\- Crear directorios.\
\- Validar rutas.\
\- Crear archivos temporales.\
\- Realizar escrituras atómicas.\
\- Gestionar caché.\
\- Eliminar recursos temporales.\
\- Calcular hashes.

\### \*\*Contrato\*\*

\`\`\`\
use std::path::PathBuf;

/// Provides controlled access to application storage.\
pub trait StorageProvider: Send + Sync {\
&#32;&#32;&#32;&#32;fn project\_root(&self, project\_id: ProjectId) -\> Result\<PathBuf, StorageError\>;

&#32;&#32;&#32;&#32;fn create\_project\_directory(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;project\_id: ProjectId,\
&#32;&#32;&#32;&#32;) -\> Result\<PathBuf, StorageError\>;

&#32;&#32;&#32;&#32;fn write\_atomic(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;path: &std::path::Path,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;contents: &\[u8\],\
&#32;&#32;&#32;&#32;) -\> Result\<(), StorageError\>;

&#32;&#32;&#32;&#32;fn calculate\_hash(\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;&self,\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;path: &std::path::Path,\
&#32;&#32;&#32;&#32;) -\> Result\<String, StorageError\>;\
}\
\`\`\`

Esta interfaz es síncrona porque sus operaciones de filesystem serán pequeñas y acotadas. Los trabajos prolongados de lectura y escritura se ejecutarán fuera del runtime asíncrono.

\## \*\*11.4. Módulo Dataset Management\*\*

Un dataset será registrado después de una importación exitosa.

\### \*\*Funcionalidades\*\*

\- Registrar datasets.\
\- Listar datasets por proyecto.\
\- Consultar metadatos.\
\- Consultar esquema.\
\- Consultar número de registros.\
\- Consultar número de columnas.\
\- Obtener versión.\
\- Eliminar referencias de datasets.\
\- Conservar el archivo fuente.

\### \*\*Esquema de base de datos\*\*

La migración inicial podrá crear estas tablas:

\`\`\`

PRAGMA foreign\_keys = ON;

CREATE TABLE projects (\
&#32;&#32;&#32;&#32;id TEXT PRIMARY KEY,\
&#32;&#32;&#32;&#32;name TEXT NOT NULL,\
&#32;&#32;&#32;&#32;description TEXT,\
&#32;&#32;&#32;&#32;created\_at TEXT NOT NULL,\
&#32;&#32;&#32;&#32;updated\_at TEXT NOT NULL\
);

CREATE TABLE data\_sources (\
&#32;&#32;&#32;&#32;id TEXT PRIMARY KEY,\
&#32;&#32;&#32;&#32;project\_id TEXT NOT NULL,\
&#32;&#32;&#32;&#32;source\_type TEXT NOT NULL,\
&#32;&#32;&#32;&#32;original\_name TEXT NOT NULL,\
&#32;&#32;&#32;&#32;original\_path TEXT,\
&#32;&#32;&#32;&#32;content\_hash TEXT,\
&#32;&#32;&#32;&#32;imported\_at TEXT NOT NULL,

&#32;&#32;&#32;&#32;FOREIGN KEY (project\_id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;REFERENCES projects(id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;ON DELETE CASCADE\
);

CREATE TABLE datasets (\
&#32;&#32;&#32;&#32;id TEXT PRIMARY KEY,\
&#32;&#32;&#32;&#32;project\_id TEXT NOT NULL,\
&#32;&#32;&#32;&#32;source\_id TEXT NOT NULL,\
&#32;&#32;&#32;&#32;name TEXT NOT NULL,\
&#32;&#32;&#32;&#32;row\_count INTEGER,\
&#32;&#32;&#32;&#32;column\_count INTEGER NOT NULL,\
&#32;&#32;&#32;&#32;schema\_hash TEXT NOT NULL,\
&#32;&#32;&#32;&#32;current\_version\_id TEXT,\
&#32;&#32;&#32;&#32;created\_at TEXT NOT NULL,

&#32;&#32;&#32;&#32;FOREIGN KEY (project\_id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;REFERENCES projects(id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;ON DELETE CASCADE,

&#32;&#32;&#32;&#32;FOREIGN KEY (source\_id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;REFERENCES data\_sources(id)\
);

CREATE TABLE dataset\_versions (\
&#32;&#32;&#32;&#32;id TEXT PRIMARY KEY,\
&#32;&#32;&#32;&#32;dataset\_id TEXT NOT NULL,\
&#32;&#32;&#32;&#32;version\_number INTEGER NOT NULL,\
&#32;&#32;&#32;&#32;content\_hash TEXT NOT NULL,\
&#32;&#32;&#32;&#32;storage\_uri TEXT NOT NULL,\
&#32;&#32;&#32;&#32;created\_at TEXT NOT NULL,

&#32;&#32;&#32;&#32;UNIQUE(dataset\_id, version\_number),

&#32;&#32;&#32;&#32;FOREIGN KEY (dataset\_id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;REFERENCES datasets(id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;ON DELETE CASCADE\
);

CREATE TABLE jobs (\
&#32;&#32;&#32;&#32;id TEXT PRIMARY KEY,\
&#32;&#32;&#32;&#32;project\_id TEXT NOT NULL,\
&#32;&#32;&#32;&#32;operation TEXT NOT NULL,\
&#32;&#32;&#32;&#32;status TEXT NOT NULL,\
&#32;&#32;&#32;&#32;progress REAL,\
&#32;&#32;&#32;&#32;error\_code TEXT,\
&#32;&#32;&#32;&#32;created\_at TEXT NOT NULL,\
&#32;&#32;&#32;&#32;started\_at TEXT,\
&#32;&#32;&#32;&#32;finished\_at TEXT,

&#32;&#32;&#32;&#32;FOREIGN KEY (project\_id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;REFERENCES projects(id)\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;&#32;ON DELETE CASCADE\
);

CREATE INDEX idx\_datasets\_project\
&#32;&#32;&#32;&#32;ON datasets(project\_id);

CREATE INDEX idx\_jobs\_project\_status\
&#32;&#32;&#32;&#32;ON jobs(project\_id, status);

\`\`\`

\*\*Nota de implementación:\*\* las migraciones posteriores deberán resolver la referencia circular entre \`datasets.current\_version\_id\` y \`dataset\_versions.id\`, y verificar que la versión pertenece al mismo dataset. La definición inicial se puede simplificar manteniendo \`current\_version\_id\` como metadato de aplicación hasta incorporar esa restricción.

\## \*\*11.5. Módulo Data Import\*\*

Será el componente más importante de esta fase.

\### \*\*Formatos iniciales\*\*

\| Formato \| Soporte          \|\
\| ------- \| ---------------- \|\
\| CSV     \| Completo inicial \|\
\| TSV     \| Completo inicial \|\
\| XLSX    \| Completo inicial \|\
\| XLS     \| Lectura básica   \|\
\| XLSB    \| Posterior        \|\
\| ODS     \| Posterior        \|\
\| JSON    \| Posterior        \|\
\| Parquet \| Posterior        \|

\### \*\*Flujo de importación\*\*

\\#chatgpt-mermaid-\\\_r\_4jr\\\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(237, 237, 237);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .error-icon{fill:rgb(48, 48, 48);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .error-text{fill:rgb(237, 237, 237);stroke:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .marker.cross{stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4jr\\\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ p{margin:0;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .cluster-label text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .cluster-label span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .label text,#chatgpt-mermaid-\\\_r\_4jr\\\_ span{fill:rgb(237, 237, 237);color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node path{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .rough-node .label text,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node .label text,#chatgpt-mermaid-\\\_r\_4jr\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4jr\\\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .rough-node .label,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node .label,#chatgpt-mermaid-\\\_r\_4jr\\\_ .image-shape .label,#chatgpt-mermaid-\\\_r\_4jr\\\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .root .anchor path{fill:rgb(175, 175, 175)!important;stroke-width:0;stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .arrowheadPath{fill:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgePath .path{stroke:rgb(175, 175, 175);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .flowchart-link{stroke:rgb(175, 175, 175);fill:none;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgeLabel{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgeLabel p{background-color:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgeLabel rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .labelBkg{background-color:rgba(0, 0, 0, 0.5);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .cluster rect{fill:rgb(48, 48, 48);stroke:rgba(255, 255, 255, 0.15);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .cluster text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .cluster span{color:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(48, 48, 48);border:1px solid rgba(255, 255, 255, 0.15);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(237, 237, 237);}#chatgpt-mermaid-\\\_r\_4jr\\\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .icon-shape,#chatgpt-mermaid-\\\_r\_4jr\\\_ .image-shape{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .icon-shape p,#chatgpt-mermaid-\\\_r\_4jr\\\_ .image-shape p{background-color:rgb(0, 0, 0);padding:2px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .icon-shape .label rect,#chatgpt-mermaid-\\\_r\_4jr\\\_ .image-shape .label rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node rect,#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].cluster rect,#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node polygon{stroke:url(#chatgpt-mermaid-\\\_r\_4jr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node path{stroke:url(#chatgpt-mermaid-\\\_r\_4jr\\\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node circle{stroke:url(#chatgpt-mermaid-\\\_r\_4jr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].icon-shape .icon{fill:url(#chatgpt-mermaid-\\\_r\_4jr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4jr\\\_ \[data-look="neo"\].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\\\_r\_4jr\\\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node tspan\[font-weight="normal"\],#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgeLabels tspan\[font-weight="normal"\]{font-weight:600;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node rect,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node circle,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node ellipse,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node polygon,#chatgpt-mermaid-\\\_r\_4jr\\\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .edgePaths .flowchart-link{stroke:rgb(175, 175, 175);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\\\_r\_4jr\\\_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-\\\_r\_4jr\\\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}User selects fileValidate fileIdentify formatInspect metadataGenerate previewConfigure importCreate import JobRead sourceNormalize schemaWrite ParquetCalculate hashPersist metadataComplete JobOpen Dataset Explorer

\### \*\*CSV\*\*

Se deberán soportar:

\- Delimitadores configurables.\
\- UTF-8 y detección de codificación.\
\- Encabezados opcionales.\
\- Valores nulos configurables.\
\- Tipos de datos.\
\- Separadores decimales.\
\- Vista previa.\
\- Errores de filas.

\### \*\*XLSX\*\*

Se deberán soportar:

\- Listado de hojas.\
\- Selección de hoja.\
\- Vista previa.\
\- Encabezados configurables.\
\- Detección de rangos.\
\- Conversión de fechas.\
\- Conversión de celdas vacías.\
\- Detección de errores de lectura.

Se utilizará Calamine para leer las hojas y Polars para construir el DataFrame resultante.

Hay una decisión importante: no se deberá cargar un libro de Excel completo en memoria si el archivo puede procesarse progresivamente. Calamine ofrece una interfaz de lectura de celdas progresiva para XLSX/XLSB; se evaluará para importaciones grandes.&#x20;

\[image\](https://www.google.com/s2/favicons?domain=https://docs.rs\\&sz=32)

docs.rs+1



\### \*\*Normalización del esquema\*\*

Ejemplo:

\| Entrada Excel \| Tipo detectado \| Tipo interno      \|\
\| ------------- \| -------------- \| ----------------- \|\
\| Nombre        \| Texto          \| String            \|\
\| Edad          \| Entero         \| Int64             \|\
\| Precio        \| Decimal        \| Float64 o Decimal \|\
\| Fecha         \| Fecha          \| Date/Datetime     \|\
\| Activo        \| Booleano       \| Boolean           \|\
\| Observaciones \| Vacío          \| String nullable   \|

La detección deberá admitir ambigüedad.

Por ejemplo, \`01/02/2026\` no debe interpretarse automáticamente sin considerar la configuración regional o una confirmación del usuario.

\### \*\*11.6. Vista previa de datos\*\*

La primera versión del Data Explorer deberá permitir:

\- Visualizar columnas.\
\- Visualizar registros.\
\- Navegar entre páginas.\
\- Ver tipos de datos.\
\- Consultar dimensiones.\
\- Mostrar nulos.\
\- Ordenar columnas.\
\- Buscar texto en la vista previa.

La vista previa se limitará a un número configurable de registros y columnas.

La interfaz no recibirá todo el dataset, únicamente una página de resultados.

\## \*\*11.7. Job Manager básico\*\*

Se implementará un gestor de trabajos que pueda ejecutar:

\- Importaciones.\
\- Lecturas de archivos.\
\- Generación de metadatos.\
\- Operaciones de almacenamiento.

Tendrá:

\- Cola de trabajos.\
\- Estado.\
\- Progreso.\
\- Cancelación.\
\- Errores.\
\- Historial.

Para operaciones de CPU o I/O bloqueante se utilizará \`tokio::task::spawn\_blocking\` o un pool dedicado. No se ejecutará directamente una operación pesada dentro de un handler async de Tauri.

\### \*\*11.8. Organización interna de Etapa 1\*\*

Se añadirán estas carpetas:

\`\`\`\
crates/\
│\
├── domain/src/\
│   ├── project/\
│   │   ├── entity.rs\
│   │   ├── repository.rs\
│   │   └── value\_objects.rs\
│   │\
│   ├── dataset/\
│   │   ├── entity.rs\
│   │   ├── version.rs\
│   │   └── repository.rs\
│   │\
│   ├── datasource/\
│   │   ├── entity.rs\
│   │   └── source\_type.rs\
│   │\
│   └── job/\
│       ├── entity.rs\
│       └── status.rs\
│\
├── application/src/\
│   ├── projects/\
│   │   ├── create.rs\
│   │   ├── list.rs\
│   │   ├── get.rs\
│   │   └── delete.rs\
│   │\
│   ├── datasets/\
│   │   ├── list.rs\
│   │   ├── get.rs\
│   │   └── preview.rs\
│   │\
│   ├── imports/\
│   │   ├── import.rs\
│   │   ├── preview.rs\
│   │   └── detect\_format.rs\
│   │\
│   └── jobs/\
│       ├── manager.rs\
│       └── cancellation.rs\
│\
├── infrastructure/src/\
│   ├── excel/\
│   │   └── calamine\_reader.rs\
│   ├── csv/\
│   │   └── csv\_reader.rs\
│   ├── polars/\
│   │   └── dataframe\_adapter.rs\
│   ├── filesystem/\
│   │   └── local\_storage.rs\
│   └── sqlite/\
│       └── repositories/\
│\
└── storage/src/\
&#32;&#32;&#32;&#32;├── migrations/\
&#32;&#32;&#32;&#32;└── repositories/\
\`\`\`

\## \*\*11.9. Interfaz de usuario de Etapa 1\*\*

La primera versión visual tendrá estas pantallas:

\*\*Data Platform\*\*

UI specification

Home

\# \*\*Welcome back\*\*

Your data analysis workspace

\# \*\*0\*\*

Projects

\# \*\*0\*\*

Datasets

\*\*Create a project\*\*

Organize your data, analyses and reports.

New project

\*\*Import data\*\*

CSV, XLSX and other supported formats.

Select a file

Conceptual layout, not a finished application screenshot.

El workspace del proyecto tendrá:

\- Project header.\
\- Dataset navigation.\
\- Import button.\
\- Dataset table.\
\- Job activity.\
\- Metadata panel.

No se implementará todavía un constructor de dashboards.

\## \*\*11.10. Criterios de aceptación de la Etapa 1\*\*

\## \*\*Definition of Done — Workspace & Data\*\*

\*\*Progreso\*\*

\# \*\*0/20\*\*

Crear proyectos y persistirlos en SQLite.

Listar, consultar y editar proyectos.

Eliminar proyectos respetando sus dependencias.

Crear estructura de directorios de cada proyecto.

Importar archivos CSV válidos.

Importar archivos XLSX con varias hojas.

Permitir seleccionar una hoja de Excel.

Mostrar vista previa antes de importar.

Detectar y normalizar tipos de columnas.

Guardar datasets procesados en Parquet.

Calcular SHA-256 de los archivos de origen y resultados.

Registrar fuentes, datasets y versiones.

Consultar datasets desde otro inicio de la aplicación.

Mostrar registros mediante paginación.

Ejecutar importaciones mediante Jobs.

Mostrar progreso y errores de importación.

Cancelar trabajos cuando sea técnicamente posible.

Recuperar el estado de los trabajos al reiniciar.

Mantener intactos los archivos originales.

Completar pruebas de integración de importación y almacenamiento.

\## \*\*11.11. Etapa 2 — Data Engine\*\*

Objetivo: transformar datasets sin modificar los archivos originales. Cada transformación aplicada crea una versión nueva del dataset.

\*\*Alcance\*\*

\- Recetas declarativas: una lista ordenada de pasos (seleccionar, renombrar, cambiar tipo, filtrar, ordenar, quitar duplicados).\
\- Vista previa de una receta sobre la página del Data Explorer, sin escribir archivos.\
\- Versiones de dataset: un archivo Parquet por versión, con la versión padre y la receta en SQLite.\
\- Agregaciones (group-by), joins y unions entre datasets del mismo proyecto.\
\- Exportar una versión a CSV, Parquet o XLSX.

\*\*Fuera de alcance\*\*

\- Perfilado, limpieza asistida y EDA (Etapa 3).\
\- SQL del usuario (Etapa 5). Ver ADR-007.

\*\*Reglas\*\*

\- Polars ejecuta las recetas con la API lazy.\
\- La receta es un dato del dominio. La lógica de negocio no depende de Polars.\
\- Un paso inválido da \`VALIDATION\_FAILED\` con el número del paso.\
\- Una receta tiene un máximo de 50 pasos.\
\- La versión importada se guarda en \`v1.parquet\`. Cada versión nueva se guarda en \`<versionId>.parquet\`: dos jobs del mismo dataset nunca escriben el mismo archivo.\
\- La versión nueva es la versión actual. Las versiones anteriores no cambian.\
\- Una agregación (group-by) es un paso de receta. Su resultado es una versión nueva del mismo dataset, con su linaje.\
\- Join y union son pasos de receta que leen otro dataset del mismo proyecto. La receta guardada fija la versión que leyó.\
\- Una exportación es un job. Escribe la versión en el archivo que elige el usuario. Un fallo no cambia un archivo existente.

\*\*Criterios de aceptación\*\*

1\. Previsualizar una receta sin cambiar el archivo guardado.\
2\. Aplicar una receta como job y crear una versión nueva.\
3\. Listar y abrir cada versión de un dataset.\
4\. Ver la receta y la versión padre de cada versión.\
5\. Agregar filas por columnas con count, sum, mean, min y max.\
6\. Unir dos datasets por columnas clave (inner, left).\
7\. Concatenar datasets con columnas compatibles.\
8\. Exportar una versión a CSV, Parquet y XLSX.\
9\. Mantener la vista previa por debajo de 1 s con 1 000 000 de filas en build release, sin búsqueda.\
10\. Pruebas de integración de cada operación.

\## \*\*11.12. Etapa 3 — Data Preparation Studio\*\*

Objetivo: entender la calidad de un dataset y limpiarlo con pasos de receta.

\*\*Alcance\*\*

\- Perfil de columnas de una versión: nulos, valores distintos, mínimo, máximo, media, desviación estándar, cuartiles, valores frecuentes e histograma.\
\- Problemas de calidad detectados a partir del perfil: nulos, duplicados, espacios sobrantes, columnas constantes y valores atípicos (IQR).\
\- Pasos de limpieza: rellenar nulos, quitar nulos, recortar espacios, cambiar mayúsculas y minúsculas, y reemplazar valores.\
\- Limpieza asistida: cada problema propone un paso de receta.\
\- EDA: matriz de correlación de columnas numéricas y distribución por categoría.

\*\*Fuera de alcance\*\*

\- ECharts y dashboards (Etapa 4). Los gráficos de la Etapa 3 usan SVG y CSS.\
\- Pruebas estadísticas y Python (Etapa 5).

\*\*Reglas\*\*

\- El perfil es un job. El resultado se guarda en SQLite por versión. Una versión no cambia, así que su perfil sigue siendo válido.\
\- El perfil incluye un máximo de 200 columnas, 10 valores frecuentes por columna y un histograma de 20 intervalos.\
\- NaN e infinito no entran en las estadísticas numéricas ni en el histograma.\
\- Una sugerencia de limpieza no cambia datos. El usuario añade el paso a la receta, ve la vista previa y aplica una versión nueva.

\*\*Criterios de aceptación\*\*

1\. Calcular el perfil de una versión como job y leerlo sin calcularlo de nuevo.\
2\. Ver el perfil de cada columna con su histograma y sus valores frecuentes.\
3\. Ver los problemas de calidad de una versión.\
4\. Limpiar con pasos de receta y crear una versión nueva.\
5\. Añadir el paso que propone un problema con un clic.\
6\. Ver la matriz de correlación y la distribución por categoría.\
7\. Pruebas de integración de cada operación y medición con 1 000 000 de filas.

\## \*\*11.13. Etapa 4 — BI Studio\*\*

Objetivo: mostrar los datos en gráficos guardados y reunirlos en dashboards.

\*\*Alcance\*\*

\- Gráficos con Apache ECharts: barras, líneas, dispersión y circular.\
\- Un gráfico usa una versión de un dataset, una receta, una columna X y una medida (conteo, suma, media, mínimo o máximo de una columna Y).\
\- Gráficos guardados por proyecto en SQLite.\
\- Dashboards por proyecto: una cuadrícula de gráficos guardados.\
\- Filtro global de dashboard sobre una columna. Aplica a los gráficos del mismo dataset.\
\- Exportar un gráfico como imagen PNG.

\*\*Fuera de alcance\*\*

\- Arrastrar y redimensionar gráficos con el ratón.\
\- Mapas, gráficos 3D y gráficos en tiempo real.\
\- Exportar un dashboard completo (Etapa 9).

\*\*Reglas\*\*

\- Los datos de un gráfico salen del motor de la Etapa 2: la receta del gráfico más un paso \`aggregate\`. No hay comando nuevo para agregar.\
\- Un gráfico de dispersión no agrega. Usa una muestra de 5 000 filas como máximo.\
\- Un gráfico de barras o circular muestra las 50 categorías con la medida mayor. Un gráfico de líneas muestra 1 000 puntos como máximo, en orden de X.\
\- La cuadrícula del dashboard tiene dos columnas. Cada gráfico ocupa media fila o una fila completa. Unos botones cambian el orden.\
\- El filtro global es un paso \`filter\` que se añade al final de la receta de cada gráfico del mismo dataset.\
\- Un gráfico guardado fija la versión del dataset. Si la versión ya no existe, el gráfico muestra un error y no se borra.

\*\*Criterios de aceptación\*\*

1\. Crear un gráfico de cada tipo desde una versión y ver la vista previa.\
2\. Guardar, abrir, cambiar y borrar gráficos de un proyecto.\
3\. Crear un dashboard, añadir gráficos, cambiar su ancho y su orden.\
4\. Aplicar un filtro global a un dashboard.\
5\. Exportar un gráfico como PNG.\
6\. Mostrar un gráfico de 1 000 000 de filas en menos de 1 s en una build release.\
7\. Pruebas de integración de cada operación.

\## \*\*11.14. Etapa 5 — Professional Analytics\*\*

Objetivo: consultar los datos con SQL y hacer pruebas estadísticas con un Python Worker.

\*\*Alcance\*\*

\- Paso \`sql\` de la receta: una consulta SELECT con Polars SQL. La tabla \`data\` tiene las filas de los pasos anteriores.\
\- Python Worker independiente (sección 7). Usa el Python del usuario y \`uv\`.\
\- Pruebas estadísticas: prueba t, ANOVA, chi-cuadrado, normalidad y regresión lineal.

\*\*Fuera de alcance\*\*

\- DuckDB (ver ADR-007).\
\- Un Python incluido en el instalador.\
\- Machine Learning y forecasting (Etapa 6).\
\- Código Python del usuario.

\*\*Reglas\*\*

\- La consulta SQL solo lee la tabla \`data\`. El paso rechaza las funciones de tabla (por ejemplo \`read_csv\`), porque leen cualquier archivo.\
\- El paso SQL acepta una sola sentencia SELECT. Rechaza CREATE, DROP, DELETE y varias sentencias.\
\- Para leer otro dataset en SQL, añada antes un paso \`join\` o \`union\`.\
\- La app busca \`uv\` en el PATH. Si no hay \`uv\`, la app muestra cómo instalarlo y deshabilita las pruebas estadísticas. El resto de la app funciona.\
\- El worker se ejecuta bajo demanda, con un límite de tiempo. El usuario puede cancelar el job y la app termina el proceso.\
\- El worker solo lee el archivo Parquet que la app le da. Devuelve un resultado JSON por stdout.

\*\*Criterios de aceptación\*\*

1\. Aplicar un paso SQL con GROUP BY y guardar el resultado como una versión nueva.\
2\. Rechazar una consulta SQL que lee un archivo.\
3\. Detectar \`uv\` y preparar el entorno del worker.\
4\. Hacer cada prueba estadística sobre una versión y ver el resultado.\
5\. Cancelar una prueba en curso. El proceso del worker termina.\
6\. Sin \`uv\`, la app muestra un mensaje claro y no falla.\
7\. Pruebas de integración de cada operación.

\## \*\*11.15. Etapa 6 — Predictive Analytics\*\*

Objetivo: pronosticar series de tiempo y entrenar modelos que predicen una columna.

\*\*Alcance\*\*

\- Forecast de una serie de tiempo con Holt-Winters (statsmodels): tendencia amortiguada y estacionalidad si hay datos suficientes.\
\- Modelos de scikit-learn: regresión y clasificación. Algoritmos: lineal o logístico, random forest y gradient boosting (\`HistGradientBoosting\`).\
\- Métricas de un modelo con una partición de prueba del 20 %.\
\- Importancia de las variables por permutación.\
\- Modelos guardados por proyecto. Una predicción con un modelo crea una versión nueva del dataset con la columna \`prediction\`.

\*\*Fuera de alcance\*\*

\- XGBoost: \`HistGradientBoosting\` de scikit-learn cubre el caso sin otra dependencia.\
\- Ajuste automático de hiperparámetros, redes neuronales y modelos en GPU.\
\- Exportar un modelo para otra aplicación.

\*\*Reglas\*\*

\- El forecast es un análisis más (sección 11.14). Las fechas deben ser días, semanas o meses. El forecast suma los valores de cada periodo.\
\- El intervalo del 95 % del forecast es una aproximación con la desviación de los residuos.\
\- Las columnas de texto se codifican con one-hot. Una columna con más de 50 categorías no se acepta como variable.\
\- El worker guarda el modelo con \`joblib\` en la carpeta \`models\` del proyecto. La app solo carga modelos de esa carpeta, porque un archivo pickle puede ejecutar código.\
\- La partición de prueba usa una semilla fija (42), así el resultado se repite.

\*\*Criterios de aceptación\*\*

1\. Pronosticar una serie mensual y ver la historia, el forecast y el intervalo en un gráfico.\
2\. Entrenar un modelo de regresión y uno de clasificación, y ver sus métricas.\
3\. Ver la importancia de las variables de un modelo.\
4\. Guardar, listar y borrar los modelos de un proyecto.\
5\. Predecir con un modelo sobre una versión y guardar el resultado como versión nueva.\
6\. Rechazar una predicción si faltan columnas del modelo.\
7\. Pruebas de integración de cada operación.

\## \*\*11.16. Etapa 7 — AI Data Analyst\*\*

Objetivo: responder preguntas sobre un dataset con un modelo de IA y proponer una consulta SQL que el usuario revisa.

\*\*Alcance\*\*

\- El usuario elige un proveedor: OpenRouter, Ollama o Anthropic. La app funciona completa sin ninguno.\
\- OpenRouter: modelos gratis y de pago con una sola clave. El modelo por defecto es \`openrouter/free\`. La lista tiene solo modelos de texto con salida JSON.\
\- Ollama: modelos en este equipo, sin clave y sin internet.\
\- Anthropic: el SDK oficial de Rust (\`anthropic\`). Modelos: \`claude-opus-5-6\` (por defecto), \`claude-sonnet-5-6\` y \`claude-haiku-5-5\`.\
\- Cada clave de API se guarda en el almacén de credenciales del sistema operativo (crate \`keyring\`). La clave nunca va al frontend.\
\- El analista recibe un resumen: columnas y tipos después de la receta, número de filas y estadísticas del perfil. Nunca recibe las filas.\
\- La respuesta tiene un texto y una consulta SQL opcional. La app ejecuta la consulta en este equipo y muestra el resultado debajo de la respuesta. El usuario puede abrir la consulta en la vista SQL.

\*\*Fuera de alcance\*\*

\- Otros proveedores directos. OpenRouter da acceso a la mayoría.\
\- Conversaciones de varios turnos y agentes que ejecutan consultas solos.\
\- Enviar filas al proveedor.

\*\*Reglas\*\*

\- La tarjeta dice qué datos salen de la app antes de la primera pregunta.\
\- Las estadísticas del perfil van solo sin receta, porque describen la versión guardada.\
\- La salida usa structured outputs. Con Opus y Sonnet, la petición usa \`fallbacks: "default"\` (beta \`server-side-fallback-2026-07-01\`).\
\- La consulta propuesta pasa por la misma validación que un paso SQL del usuario: no puede leer archivos.\
\- Los errores del proveedor usan el código \`AI_PROVIDER_ERROR\`. Los registros nunca tienen la clave.

\*\*Criterios de aceptación\*\*

1\. Guardar, usar y borrar una clave de API sin que el frontend la reciba.\
2\. Preguntar sobre una versión con receta y recibir una respuesta.\
3\. Ver el resultado de la consulta propuesta y abrirla en la vista SQL.\
4\. Comprobar con una prueba que el contexto enviado no tiene filas.\
5\. Mostrar un mensaje claro para una clave incorrecta o sin conexión.

\## \*\*11.17. Etapa 8 — Opportunity Discovery\*\*

Objetivo: encontrar patrones de negocio en una medida sin que el usuario elija una prueba.

\*\*Alcance\*\*

\- Un análisis \`discover\` (sección 11.14) con una medida, de 1 a 10 dimensiones y una columna de fecha opcional.\
\- Patrones por dimensión: el valor líder, la concentración (pocos valores hacen el 80 % del total) y los segmentos con una media muy distinta (ANOVA con p < 0,05).\
\- Patrones por fecha: tendencia mensual (regresión lineal con p < 0,05) y cambio del último mes de 20 % o más.\
\- Una tabla de hallazgos ordenada por fuerza, de 0 a 1, con un máximo de 15 hallazgos.

\*\*Fuera de alcance\*\*

\- Detección de anomalías en tiempo real y alertas.\
\- Hallazgos con IA. El usuario puede preguntar al AI Analyst (sección 11.16) sobre un hallazgo.

\*\*Reglas\*\*

\- El cálculo es local, en el Python Worker. No hay datos que salgan de la app.\
\- Una dimensión con más de 500 valores o con totales negativos no da hallazgos.\
\- Un segmento necesita 5 filas o más para comparar su media.\
\- La conclusión dice que un patrón no es una causa.

\*\*Criterios de aceptación\*\*

1\. Ejecutar un discovery con dimensiones y fecha, y ver los hallazgos ordenados.\
2\. Rechazar columnas repetidas y más de 10 dimensiones.\
3\. Guardar el resultado en la lista de análisis.\
4\. Pruebas del worker con datos que tienen un líder, un segmento distinto y una tendencia.

\## \*\*11.18. Etapa 9 — Reporting + Automation\*\*

Objetivo: entregar resultados fuera de la app y repetir un análisis con datos nuevos.

\*\*Alcance\*\*

\- Exportar un dashboard como un reporte: un solo archivo HTML con los gráficos como imágenes PNG, el filtro y la fecha.\
\- Refrescar un dataset: leer otra vez el archivo de origen y aplicar otra vez la receta.\
\- Guardar las opciones de importación con el origen (columna \`read\_options\`, migración 0010).

\*\*Fuera de alcance\*\*

\- Exportar a PDF o PowerPoint. El usuario imprime el HTML a PDF desde el navegador.\
\- Refrescos programados o al cambiar el archivo.

\*\*Reglas\*\*

\- El reporte no carga recursos externos ni ejecuta scripts. Una política CSP lo impide.\
\- Un refresco crea una versión nueva sin versión padre: sus pasos aplican al archivo de origen.\
\- Las versiones anteriores, los gráficos y los análisis no cambian. Cada uno conserva su versión.\
\- Un origen importado antes de v0.9.0 no tiene opciones guardadas. El usuario debe importar el archivo otra vez.\
\- Un refresco no reproduce la columna \`prediction\` de un modelo. El usuario debe predecir otra vez.

\*\*Criterios de aceptación\*\*

1\. Exportar un dashboard con su filtro y abrir el archivo sin conexión.\
2\. Rechazar una ruta que no es \`.html\` y un texto que no es HTML.\
3\. Refrescar un dataset con filas nuevas y ver la receta aplicada una sola vez.\
4\. Un archivo de origen que no existe falla el job y no deja archivos temporales.

\## \*\*11.19. Etapa 10 — Plugins, conectores y seguridad\*\*

Objetivo: leer más orígenes de datos, permitir formatos de otras personas y preparar la versión 1.0.

\*\*Alcance\*\*

\- Conector Parquet: tablas planas.\
\- Conector SQLite (\`.sqlite\`, \`.sqlite3\`, \`.db\`): una tabla o una vista, en modo de solo lectura.\
\- Plugins WebAssembly que agregan un tipo de archivo. Un plugin convierte los bytes de un archivo a CSV (ADR-014 y \`docs/development/plugins.md\`).\
\- Un plugin de ejemplo para JSON Lines.\
\- Documento de seguridad, hashes SHA-256 y SBOM en cada release.

\*\*Fuera de alcance\*\*

\- Conectores de red, por ejemplo PostgreSQL. Necesitan credenciales y una interfaz nueva.\
\- Tienda de plugins, y plugins de gráficos, de IA o de exportación.\
\- Firma del instalador. Necesita un certificado del propietario del producto.

\*\*Reglas\*\*

\- Un plugin no tiene imports: no puede usar archivos, red ni procesos.\
\- Un plugin tiene límites de memoria, de instrucciones y de tamaño de archivo.\
\- Un plugin no puede reemplazar un tipo de archivo que Datara ya lee. Dos plugins no pueden leer el mismo tipo.\
\- Quitar un plugin no borra datasets. Un refresco de esos datasets necesita el plugin.

\*\*Criterios de aceptación\*\*

1\. Importar un archivo Parquet y una tabla de una base SQLite.\
2\. Instalar un plugin, importar un archivo con él y quitarlo.\
3\. Rechazar un plugin con imports, sin fin o con un tipo de archivo de Datara.\
4\. Compilar el plugin de ejemplo y ejecutarlo en la app.\
5\. Publicar los hashes y el SBOM con cada release.

\## \*\*11.20. Etapa 11 — Laboratorio de análisis completo\*\*

Objetivo: una persona abre Datara con un archivo CSV y termina con un dashboard que explica sus metas. Una persona que conoce Power BI o Tableau no necesita un curso.

\*\*Alcance\*\*

\- Importación robusta: codificación, delimitador, tipos con todas las filas, y fechas y números en texto.\
\- Pasos de limpieza: fechas y números en texto, dividir, despivotar, rellenar, muestrear y listas de valores.\
\- Fórmulas de DAX y de Excel en columnas calculadas y medidas.\
\- Un modelo de datos con relaciones entre las tablas del proyecto.\
\- Reportes con páginas, visuales con posición libre, filtros, segmentadores, metas y filtro cruzado.\
\- Un espacio de trabajo con cinta, vistas y paneles, como Power BI.\
\- Consultas SQL sobre todas las tablas del proyecto.\
\- Un reporte rápido automático con metas, y hallazgos sin IA.\
\- Tres proveedores de IA opcionales: OpenRouter, con modelos gratuitos y de pago, Ollama, local y gratuito, y Claude, de pago.

\*\*Fuera de alcance\*\*

\- Edición de un mismo proyecto por varias personas.\
\- Publicación de reportes en un servidor de Datara.\
\- Compatibilidad con archivos \`.pbix\` o \`.twbx\`.\
\- Contextos de evaluación completos de DAX, por ejemplo \`USERELATIONSHIP\` y la inteligencia de tiempo.

\*\*Reglas\*\*

\- Todas las funciones base son gratuitas y locales. Un servicio de pago es siempre opcional.\
\- Cada operación tiene un camino con botones o con arrastrar y soltar. La fórmula y el SQL son otra forma de hacer lo mismo.\
\- Datara no adivina el orden del día y del mes. Si los dos órdenes son posibles, el usuario elige. La misma regla vale para el separador de miles y el decimal.\
\- Una división por cero da un nulo, para no cambiar una suma ni un gráfico.\
\- Una medida de dos tablas cuenta una sola vez cada fila de la tabla relacionada, aunque muchas filas la usen.\
\- Un error de fórmula dice qué parte está mal y cómo corregirla.

\*\*Criterios de aceptación\*\*

1\. Importar un CSV con \`;\`, codificación Windows-1252 y fechas \`dd/mm/aaaa\`, sin cambiar opciones.\
2\. Crear una columna y una medida con una fórmula de DAX y con una fórmula de Excel.\
3\. Construir una página con una meta, un gráfico, una tabla y un segmentador, solo con arrastrar y soltar.\
4\. Exportar el reporte y abrirlo sin conexión.\
5\. Hacer el análisis completo sin una clave de API.

\## \*\*11.21. Etapa 12 — Flujo guiado y análisis con IA verificable\*\*

Objetivo: una persona abre cualquier archivo de Excel o CSV, aunque tenga errores, y llega a un dashboard que responde su pregunta. Lo hace sola, con la ayuda de la app, o con una IA que propone el proceso completo.

\*\*Base del flujo\*\*

Los métodos de los analistas y de los ingenieros de datos tienen una parte común. Datara la usa como guía.

\| Paso \| Google \| CRISP-DM \| Ingeniería de datos \| En Datara \|\
\| --- \| --- \| --- \| --- \| --- \|\
\| 1 \| Ask \| Comprensión del negocio \| Requisitos \| Preguntar: la decisión y la pregunta \|\
\| 2 \| Prepare \| Comprensión de los datos \| Ingesta, capa bronce \| Obtener: archivos, hojas y tablas \|\
\| 3 \| Process \| Preparación de los datos \| Transformación, capa plata \| Limpiar: correcciones con su razón \|\
\| 4 \| Process \| Preparación de los datos \| Modelo, capa oro \| Conectar: relaciones entre tablas \|\
\| 5 \| Analyze \| Modelado \| Servicio \| Explorar: gráficos recomendados \|\
\| 6 \| Share \| Despliegue \| Servicio \| Reportar: dashboard, metas y hallazgos \|\
\| 7 \| Act \| Evaluación \| Calidad y linaje \| Verificar: fuente, pasos, filas y cálculos \|

\*\*Alcance\*\*

\- Detección de tablas en hojas con títulos, notas, totales, gráficos y varias tablas.\
\- Borrar filas a mano, y usar la primera fila como nombres.\
\- Correcciones recomendadas con su razón: espacios, escrituras distintas, totales, tipos, duplicados y nulos.\
\- Gráficos recomendados con la pregunta que responden y la razón.\
\- Una vista guiada con los siete pasos y el estado de cada uno.\
\- Un plan de análisis hecho por una IA: correcciones, columnas, medidas, páginas y metas.\
\- Conclusiones escritas por la IA, con la verificación de cada número.

\*\*Fuera de alcance\*\*

\- Que la IA cambie los datos sin la aprobación del usuario.\
\- Que la IA reciba las filas de una tabla.\
\- Uniones y tablas nuevas en el plan de la IA. El usuario las hace en la vista de datos.

\*\*Reglas\*\*

\- El archivo original no cambia. Cada corrección es un paso que se puede deshacer.\
\- Datara recomienda una corrección solo si es segura. El usuario decide sobre las otras.\
\- La IA propone y Datara calcula. Ningún número del dashboard viene de la IA.\
\- Datara ejecuta cada elemento del plan con los datos antes de mostrarlo. Un elemento con error no entra, y el usuario ve la razón.\
\- El usuario puede pedir a la IA que corrija los errores de su plan.\
\- Una conclusión entra en el reporte solo si Datara encuentra todos sus números en los resultados.\
\- Un número redondeado debe estar en el gráfico que la conclusión cita. Un número de otro gráfico debe ser exacto.\
\- El paso Conectar muestra las filas sin pareja y ofrece corregir la escritura de sus valores.\
\- La pantalla dice qué datos recibe el proveedor antes de enviarlos.\
\- El flujo completo funciona sin IA.

\*\*Criterios de aceptación\*\*

1\. Importar un libro de Excel con títulos, notas, totales y dos tablas, y obtener las dos tablas correctas.\
2\. Aplicar las correcciones recomendadas y obtener el número correcto de filas.\
3\. Obtener gráficos recomendados, un dashboard con una meta y hallazgos, sin IA.\
4\. Ver la fuente, el número de filas después de cada paso y el cálculo de cada gráfico.\
5\. Obtener de una IA local un plan que Datara verifica, y crear el dashboard después de aprobarlo.\
6\. Dejar fuera una conclusión con un número que no está en los resultados.

\## \*\*11.22. Etapa 13 — Preparación avanzada, modelos recomendados y rendimiento\*\*

Objetivo: Datara dice qué limpiar, cómo hacerlo y qué modelo entrenar con cada tabla. Una persona sin experiencia en modelos obtiene una predicción útil, y sabe si puede confiar en ella.

\*\*Alcance\*\*

\- Dividir una columna de texto en columnas: nombre y apellido, partes con un separador, o una parte con un nombre propio.\
\- Dividir una columna con listas en una fila por cada parte.\
\- Encontrar textos que significan un vacío, por ejemplo `N/A`, `?` o `-`.\
\- Encontrar errores de escritura: un texto raro que difiere en una letra de un texto frecuente.\
\- Leer números con una unidad, por ejemplo `12 kg`, y números con algunos valores incorrectos.\
\- Recomendar la mejor corrección de los vacíos según la distribución de la columna.\
\- Mostrar la parte de las celdas sin problemas.\
\- Recomendar qué predecir, y comparar modelos de forma automática.\
\- Buscar segmentos y filas raras.\
\- Medir y mejorar el tiempo de la importación, la tabla, el perfil, los gráficos y los modelos.

\*\*Fuera de alcance\*\*

\- Modelos de imágenes, de audio y redes neuronales.\
\- Entrenar en un servicio externo.\
\- Decidir el género o el origen de una persona por su nombre.

\*\*Reglas\*\*

\- La primera opción de cada corrección es la mejor para los datos, y Datara dice la razón.\
\- Datara no selecciona por defecto una corrección que puede cambiar un valor correcto.\
\- La división de una columna muestra las primeras filas antes de guardar el paso.\
\- Un modelo se compara con una regla simple. Si no la supera, Datara lo dice.\
\- La nota de un modelo usa filas que el modelo no vio en el entrenamiento ni en la comparación.\
\- Con igual resultado, Datara selecciona el modelo más simple.\
\- Datara avisa de las columnas que dan la respuesta, de las claves y de las clases con pocas filas.\
\- Todo funciona sin conexión después de preparar el entorno de Python, y sin servicios de pago.

\*\*Criterios de aceptación\*\*

1\. Dividir la columna `Nombre` en `Nombre` y `Apellido`, con vista previa y con dos apellidos.\
2\. Dividir una lista de géneros en filas y contar cada género en un gráfico.\
3\. Encontrar los textos que significan un vacío y los errores de escritura de un archivo de prueba.\
4\. Recibir para los vacíos una corrección distinta según los datos de la columna, con su razón.\
5\. Obtener el mejor modelo de una tabla con un botón, con la comparación y una nota clara.\
6\. Usar el modelo con una fila escrita a mano y con otra tabla.\
7\. Obtener segmentos con su descripción.\
8\. Mejorar los tiempos medidos con un millón de filas, sin cambiar los resultados.

\## \*\*11.23. Etapas 14 y siguientes\*\*

La \[especificación de evolución profesional\](professional-evolution.md) define las etapas nuevas y el estado real de cada capacidad.

\# \*\*12. Plan de ejecución detallado\*\*

Esta es la secuencia que recomiendo seguir. Cada bloque debe producir código funcional antes de avanzar al siguiente.

\## \*\*12.1. Etapa 0 — Sprint breakdown\*\*

\| Sprint \| Actividades               \| Entregable                 \|\
\| ------ \| ------------------------- \| -------------------------- \|\
\| S0.1   \| Toolchain, Git y monorepo \| Repositorio base           \|\
\| S0.2   \| Cargo Workspace y crates  \| Backend compilable         \|\
\| S0.3   \| Tauri + React             \| Aplicación ejecutable      \|\
\| S0.4   \| IPC y errores             \| Primer contrato funcional  \|\
\| S0.5   \| Logging y CI              \| Infraestructura de calidad \|\
\| S0.6   \| Documentación y pruebas   \| Foundation terminado       \|

\## \*\*12.2. Etapa 1 — Sprint breakdown\*\*

\| Sprint \| Actividades          \| Entregable                   \|\
\| ------ \| -------------------- \| ---------------------------- \|\
\| S1.1   \| Dominio y SQLite     \| Persistencia de proyectos    \|\
\| S1.2   \| Project Management   \| CRUD de proyectos            \|\
\| S1.3   \| Storage Provider     \| Gestión de archivos          \|\
\| S1.4   \| CSV Import           \| Importación funcional        \|\
\| S1.5   \| Excel Import         \| Importación XLSX             \|\
\| S1.6   \| Dataset Management   \| Registro de datasets         \|\
\| S1.7   \| Job Manager          \| Ejecuciones en segundo plano \|\
\| S1.8   \| Dataset Explorer     \| Vista previa y paginación    \|\
\| S1.9   \| Integración completa \| Flujo end-to-end             \|

\## \*\*12.3. Pruebas de integración obligatorias\*\*

Se crearán archivos de prueba bajo \`tests/fixtures/\`.

\| Archivo                    \| Propósito                     \|\
\| -------------------------- \| ----------------------------- \|\
\| \`sales\_small.csv\`          \| CSV básico.                   \|\
\| \`sales\_utf8.csv\`           \| Caracteres especiales.        \|\
\| \`sales\_semicolon.csv\`      \| Delimitador alternativo.      \|\
\| \`sales\_missing\_values.csv\` \| Valores nulos.                \|\
\| \`sales\_invalid.csv\`        \| Filas inconsistentes.         \|\
\| \`sales\_multi\_sheet.xlsx\`   \| Múltiples hojas.              \|\
\| \`sales\_dates.xlsx\`         \| Fechas y formatos regionales. \|\
\| \`sales\_empty.xlsx\`         \| Hoja vacía.                   \|\
\| \`sales\_large.csv\`          \| Pruebas de rendimiento.       \|

El escenario end-to-end principal será:

\`\`\`\
Application startup\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Create project\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Select Excel file\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Preview workbook\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Select worksheet\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Import dataset\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Generate Parquet\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Save metadata in SQLite\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Display dataset preview\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Close application\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Restart application\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;\|\
&#32;&#32;&#32;&#32;&#32;&#32;&#32;v\
Open project and recover dataset\
\`\`\`

Este flujo deberá funcionar sin conexión a Internet.

\## \*\*12.4. Etapa 2 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                          \|\
\| ------ \| -------------------------- \| ----------------------------------- \|\
\| S2.1   \| Recetas y motor Polars     \| Vista previa de transformaciones    \|\
\| S2.2   \| Versiones de dataset       \| Aplicar recetas como versiones       \|\
\| S2.3   \| UI de transformación       \| Editor de pasos con vista previa    \|\
\| S2.4   \| Agregaciones               \| Group-by como paso de receta        \|\
\| S2.5   \| Joins y unions             \| Pasos que combinan datasets         \|\
\| S2.6   \| Exportación                \| CSV, Parquet y XLSX                 \|\
\| S2.7   \| Integración completa       \| Flujo end-to-end y v0.2.0-alpha.1   \|

\## \*\*12.5. Etapa 3 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                          \|\
\| ------ \| -------------------------- \| ----------------------------------- \|\
\| S3.1   \| Perfil de columnas         \| Job de perfil con caché SQLite      \|\
\| S3.2   \| UI de perfil               \| Pestaña de perfil con histogramas   \|\
\| S3.3   \| Problemas de calidad       \| Lista de problemas por versión      \|\
\| S3.4   \| Pasos de limpieza          \| Pasos de receta de limpieza         \|\
\| S3.5   \| Limpieza asistida          \| Un problema propone un paso         \|\
\| S3.6   \| EDA                        \| Correlaciones y distribuciones      \|\
\| S3.7   \| Integración completa       \| Flujo end-to-end y v0.3.0-alpha.1   \|

\## \*\*12.6. Etapa 4 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                            \|\
\| ------ \| -------------------------- \| ------------------------------------- \|\
\| S4.1   \| ECharts y vista previa     \| Constructor de gráficos en el dataset \|\
\| S4.2   \| Gráficos guardados         \| Tabla \`charts\` y comandos CRUD        \|\
\| S4.3   \| UI de gráficos             \| Lista y página de gráficos            \|\
\| S4.4   \| Dashboards                 \| Cuadrícula con ancho y orden          \|\
\| S4.5   \| Filtro global              \| Filtro de dashboard por columna       \|\
\| S4.6   \| Exportar PNG               \| Imagen PNG de un gráfico              \|\
\| S4.7   \| Integración completa       \| Flujo end-to-end y v0.4.0-alpha.1     \|

\## \*\*12.7. Etapa 5 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                                \|\
\| ------ \| -------------------------- \| ----------------------------------------- \|\
\| S5.1   \| SQL con Polars             \| Paso \`sql\` de la receta                    \|\
\| S5.2   \| Python Worker              \| Detección de \`uv\`, entorno y protocolo NDJSON \|\
\| S5.3   \| Comparar grupos            \| Prueba t y ANOVA                          \|\
\| S5.4   \| Categorías y normalidad    \| Chi-cuadrado y prueba de normalidad       \|\
\| S5.5   \| Regresión                  \| Regresión lineal                          \|\
\| S5.6   \| Integración completa       \| Flujo end-to-end y v0.5.0-alpha.1         \|

\## \*\*12.8. Etapa 6 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                                  \|\
\| ------ \| -------------------------- \| ------------------------------------------- \|\
\| S6.1   \| Forecast                   \| Análisis \`forecast\` y gráfico               \|\
\| S6.2   \| Entrenamiento              \| Tabla \`models\`, entrenamiento y métricas     \|\
\| S6.3   \| Predicción                 \| Versión nueva con la columna \`prediction\`    \|\
\| S6.4   \| UI de modelos              \| Tarjeta Models en el dataset                \|\
\| S6.5   \| Integración completa       \| Flujo end-to-end y v0.6.0-alpha.1           \|

\## \*\*12.9. Etapa 7 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                                  \|\
\| ------ \| -------------------------- \| ------------------------------------------- \|\
\| S7.1   \| Clave de API               \| Almacén de credenciales y \`ai_status\`       \|\
\| S7.2   \| Contexto y proveedor       \| Resumen sin filas y adaptador de Claude     \|\
\| S7.3   \| UI del analista            \| Tarjeta AI Analyst y paso SQL               \|\
\| S7.4   \| Integración completa       \| Pruebas y v0.7.0-alpha.1                    \|

\## \*\*12.10. Etapa 8 — Sprint breakdown\*\*

\| Sprint \| Actividades                \| Entregable                                  \|\
\| ------ \| -------------------------- \| ------------------------------------------- \|\
\| S8.1   \| Detectores                 \| Operación \`discover\` en el worker            \|\
\| S8.2   \| UI y validación            \| Opción Opportunities en la tarjeta Statistics \|\
\| S8.3   \| Integración completa       \| Pruebas y v0.8.0-alpha.1                    \|

\## \*\*12.11. Etapa 9 — Sprint breakdown\*\*

\| Sprint \| Actividades             \| Entregable                                 \|\
\| ------ \| ----------------------- \| ------------------------------------------ \|\
\| S9.1   \| Reporte HTML            \| Botón Export report en el dashboard        \|\
\| S9.2   \| Refresco de datasets    \| Operación \`dataset.refresh\` y su botón     \|\
\| S9.3   \| Integración completa    \| Pruebas y v0.9.0-alpha.1                   \|

\## \*\*12.12. Etapa 10 — Sprint breakdown\*\*

\| Sprint \| Actividades              \| Entregable                                   \|\
\| ------ \| ------------------------ \| -------------------------------------------- \|\
\| S10.1  \| Conectores               \| Importar Parquet y SQLite                    \|\
\| S10.2  \| Plugins                  \| Host WebAssembly, tarjeta Plugins y ejemplo  \|\
\| S10.3  \| Seguridad                \| Documento, hashes y SBOM                     \|\
\| S10.4  \| Integración completa     \| Pruebas y v1.0.0-beta.1                      \|

\# \*\*13. Reglas de desarrollo del proyecto\*\*

Para evitar problemas de mantenibilidad, establecería estas reglas desde el primer commit.

\### \*\*13.1. Código\*\*

\- Documentación y comentarios en inglés.\
\- Nombres de funciones, variables y estructuras en inglés.\
\- Evitar funciones excesivamente grandes.\
\- Separar lógica de dominio de lógica de infraestructura.\
\- Evitar dependencias circulares.\
\- No utilizar \`unwrap()\` o \`expect()\` en operaciones que puedan fallar por entradas externas.\
\- No utilizar \`unsafe\` sin una justificación documentada.\
\- Aplicar manejo explícito de errores.\
\- Escribir pruebas junto con las funcionalidades.

\### \*\*13.2. Arquitectura\*\*

\- No acceder directamente a SQLite desde los componentes React.\
\- No permitir que los módulos utilicen rutas físicas arbitrariamente.\
\- No almacenar datasets en estructuras JSON gigantes.\
\- No acoplar la lógica de negocio a Polars.\
\- No acoplar la interfaz a DuckDB.\
\- No utilizar servicios externos para operaciones locales que puedan resolverse localmente.\
\- No crear funcionalidades vacías para aparentar que un módulo está terminado.

\### \*\*13.3. Commits\*\*

Recomiendo Conventional Commits:

\`\`\`\
feat(projects): implement project creation\
feat(storage): add local storage provider\
feat(import): support csv files\
feat(import): add xlsx workbook reader\
feat(jobs): implement background job manager\
test(import): add excel integration tests\
docs(architecture): document storage decisions\
\`\`\`

\### \*\*13.4. Documentación obligatoria\*\*

Cada crate deberá tener un \`README.md\` o documentación equivalente que describa:

\- Responsabilidad.\
\- Dependencias permitidas.\
\- Dependencias prohibidas.\
\- Contratos públicos.\
\- Ejemplos de uso.\
\- Pruebas.\
\- Decisiones arquitectónicas relacionadas.

\# \*\*14. Decisiones pendientes antes de una versión comercial\*\*

Hay algunas cuestiones que no conviene resolver prematuramente, pero que deben quedar registradas.

\| Tema                  \| Decisión recomendada                            \|\
\| --------------------- \| ----------------------------------------------- \|\
\| Licencia del producto \| Pendiente: evaluar propietaria o open source.   \|\
\| Actualizaciones       \| Sistema de actualización firmado.               \|\
\| Instaladores          \| MSI o NSIS para Windows.                        \|\
\| Python distribution   \| Runtime empaquetado o instalación administrada. \|\
\| Plugins externos      \| WASM/WASI y procesos aislados.                  \|\
\| Telemetría            \| Desactivada por defecto y opcional.             \|\
\| Sincronización        \| Adaptador opcional.                             \|\
\| Activación comercial  \| Separada del funcionamiento local.              \|\
\| Backup                \| Local primero, cloud opcional.                  \|

Hay una distinción importante: que las herramientas utilizadas sean gratuitas y abiertas no obliga a que tu aplicación también tenga que distribuirse bajo una licencia abierta.

La elección de licencia propia deberá revisarse antes de publicar el producto.

\# \*\*15. Roadmap posterior a la Etapa 1\*\*

Una vez completada la base, esta sería la siguiente secuencia:

\| Etapa \| Desarrollo                        \| Resultado                      \|\
\| ----- \| --------------------------------- \| ------------------------------ \|\
\| 2     \| Polars + Arrow (ver 11.11)        \| Data Engine                    \|\
\| 3     \| Profiling + Cleaning + EDA        \| Data Preparation Studio        \|\
\| 4     \| ECharts + dashboards              \| BI Studio                      \|\
\| 5     \| Python Worker + SQL (Polars SQL) + estadística \| Professional Analytics \|\
\| 6     \| ML + forecasting                  \| Predictive Analytics           \|\
\| 7     \| AI Provider Registry              \| AI Data Analyst                \|\
\| 8     \| Opportunity Discovery             \| Business Intelligence avanzado \|\
\| 9     \| Reporting + Automation            \| Professional Deliverables      \|\
\| 10    \| Plugins + conectores + seguridad  \| Release 1.0                    \|

La incorporación de Python se hará cuando comience la Etapa 5, aunque la arquitectura del Worker deberá estar diseñada desde la Etapa 0.

\# \*\*16. Referencias oficiales de implementación\*\*

Estas serán las fuentes técnicas de referencia durante el desarrollo:

\- \[Tauri 2 — Documentation\](https://v2.tauri.app/?utm\_source=chatgpt.com)

\- \[Tauri Architecture\](https://v2.tauri.app/concept/architecture/?utm\_source=chatgpt.com).&#x20;

  \[image\](https://www.google.com/s2/favicons?domain=https://v2.tauri.app\\&sz=32)

  Tauri

\- \[Calamine — Excel Reader\](https://docs.rs/calamine/latest/calamine/?utm\_source=chatgpt.com).&#x20;

  \[image\](https://www.google.com/s2/favicons?domain=https://docs.rs\\&sz=32)

  Rust

\- \[Polars Lazy API\](https://docs.pola.rs/user-guide/concepts/lazy-api/?utm\_source=chatgpt.com).&#x20;

  \[image\](https://www.google.com/s2/favicons?domain=https://docs.pola.rs\\&sz=32)

  Polars user guide

\- \[DuckDB Rust Client\](https://duckdb.org/docs/current/clients/rust?utm\_source=chatgpt.com).&#x20;

  \[image\](https://www.google.com/s2/favicons?domain=https://duckdb.org\\&sz=32)

  DuckDB

\- \[SQLite Write-Ahead Logging\](https://www.sqlite.org/wal.html?utm\_source=chatgpt.com)

\- \[Tokio Tutorial\](https://tokio.rs/tokio/tutorial?utm\_source=chatgpt.com)

\- \[React Documentation\](https://react.dev/?utm\_source=chatgpt.com)

\- \[TanStack Query\](https://tanstack.com/query/latest/docs/framework/react/overview?utm\_source=chatgpt.com)

\- \[Cargo Workspaces\](https://doc.rust-lang.org/cargo/reference/workspaces.html?utm\_source=chatgpt.com)

\# \*\*17. Resultado esperado de las dos primeras etapas\*\*

\# \*\*Data Platform — Foundation Release\*\*

Objetivo de las primeras dos etapas

\# \*\*Rust\*\*

Core y backend funcional.

\# \*\*React\*\*

Interfaz desktop funcional.

\# \*\*SQLite\*\*

Persistencia de proyectos.

\# \*\*Parquet\*\*

Almacenamiento de datasets.

\*\*Capacidades disponibles\*\*

\- Crear y gestionar proyectos.\
\- Importar CSV y Excel.\
\- Seleccionar hojas de trabajo.\
\- Inspeccionar datos.\
\- Detectar tipos de columnas.\
\- Normalizar y guardar datasets.\
\- Gestionar trabajos en segundo plano.\
\- Recuperar proyectos después de reiniciar.\
\- Ejecutar completamente offline.

  \*\*Condición de éxito:\*\* una aplicación desktop real que pueda recibir archivos de un cliente y convertirlos en datasets estructurados, persistentes y reutilizables.

\## \*\*Mi recomendación final\*\*

No empezaría implementando el módulo de análisis ni el sistema de IA. Empezaría por conseguir que el flujo de importación y almacenamiento sea impecable.

La razón es que absolutamente todas las funcionalidades posteriores —estadística, visualización, Machine Learning, IA, dashboards y reporting— dependerán de la calidad de este fundamento.

\*\*El siguiente entregable de desarrollo debería ser un repositorio inicial compilable\*\*, con:

1\. Cargo Workspace configurado.\
2\. Tauri 2 + React + TypeScript.\
3\. Crates creados y dependencias establecidas.\
4\. Primer comando IPC.\
5\. Sistema de errores y logging.\
6\. GitHub Actions.\
7\. Documentación de arquitectura y ADR.

Después de eso, pasaremos a implementar Project Management y Data Import sin tener que rediseñar la arquitectura a mitad del desarrollo.