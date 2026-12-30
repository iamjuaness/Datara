# Especificación de evolución profesional

Estado: aprobada (2026-12-25). Versión 1.0.

Este documento define el camino de Datara desde la beta 1.0 hasta un laboratorio profesional de análisis de datos.
La [especificación técnica](functional-technical-spec.md) sigue vigente para las Etapas 0 a 13. Las etapas nuevas están aquí.

## 1. Visión

> Datara es un entorno donde un analista investiga, prepara, transforma, explora, modela, interpreta y comunica datos sin cambiar de aplicación.

Una herramienta ejecuta operaciones sobre datos. Un laboratorio también valida, experimenta, documenta y entrega resultados que otra persona puede comprobar.

### Principios

1. La base es gratuita y local. Un servicio externo o de pago es siempre opcional.
2. La confianza en los datos va antes que la IA.
3. La IA propone, Datara calcula y el usuario valida.
4. Cada resultado se puede seguir hasta su origen, sus pasos y sus cálculos.
5. Cada función tiene un camino con botones. SQL y Python son otra forma de hacer el mismo trabajo.
6. Las funciones por área de negocio son plantillas sobre el mismo motor, no aplicaciones separadas.

## 2. Estado real de las capacidades

El estado se comprobó con el código al terminar la Etapa 22. **Hecho** tiene pruebas automáticas. **Parcial** funciona, pero no cubre todo el trabajo profesional. **Futuro** no existe.

| Área | Hecho | Parcial | Futuro |
| --- | --- | --- | --- |
| A. Conexiones | CSV, TSV, Excel, JSON, Parquet, SQLite, plugins, direcciones web, respuestas JSON de un servicio, hojas de Google compartidas, PostgreSQL, MySQL, SQL Server, Oracle, consulta remota, carga incremental, credenciales | Un refresco incremental no ve las filas borradas. Servicios con clave: solo con el notebook | BigQuery, Snowflake |
| B. Automatización | Receta que se repite en cada refresco, orden de dependencias, reintentos, registro por tabla, cambios de columnas, exportación CSV, XLSX y Parquet | Programación: solo con Datara abierto | Avisos por correo, refresco con Datara cerrado |
| C. Estadística | Grupos y pares con medias o rangos, correlación de Pearson, Spearman y Kendall, chi-cuadrado y Fisher, regresión lineal y logística, componentes principales, A/B, supervivencia, simulación, pronóstico, segmentos, filas raras, tamaño de efecto, supuestos y límites | — | Inferencia causal sin experimento |
| D. Machine learning | Comparación automática, validación cruzada, búsqueda de ajustes, matriz de confusión, curvas ROC y PR, límite según el costo, importancia, explicación de cada predicción, aviso de sobreajuste y de fuga de datos, comprobación con datos posteriores | — | Paso de limpieza dentro del modelo, series con muchos grupos |
| E. Programación | SQL sobre todas las tablas, fórmulas DAX y Excel, notebook de Python y SQL con variables, paquetes propios, archivos de Jupyter | Registro de experimentos: solo de los modelos | R |
| F. BI | Páginas, 22 tipos de visual, metas, filtros y filtro cruzado, tabla dinámica con subtotales, jerarquías, marca que abre otra página, comparación con el año anterior, mapa sin conexión, alertas, plantillas de cinco áreas | Alertas: solo con el proyecto abierto | Mapas de estados y ciudades con su forma, tooltips propios |
| G. Calidad y gobierno | Perfil, problemas con corrección, reglas de calidad, versiones, pasos con filas, diccionario, origen y usos de cada columna, datos personales y su ocultación | — | Catálogo de todos los proyectos, políticas de retención |
| H. Entregables | HTML sin conexión, PDF y PowerPoint con portada, conclusiones, método, fuentes, límites y diccionario, imágenes PNG | Gráficos de PowerPoint como imagen | Plantillas de empresa |
| I. IA | Preguntas con SQL, plan de análisis con verificación, investigación con hipótesis que el usuario aprueba, código de Python para el notebook, conclusiones con números comprobados | — | Ayuda de la IA dentro del editor de SQL y del notebook, explicación de modelos |
| J. Empresa | Proyectos separados, proyecto completo en un archivo `.dtr`, copia de todos los proyectos, copia diaria de los metadatos, registro de decisiones, hashes y SBOM | — | Actualización firmada, permisos |

El motor de SQL es Polars. DuckDB no está en la aplicación, porque Polars cubre las consultas y evita una compilación larga.

## 3. Mapa de etapas

Cada etapa es un pull request con pruebas, documentación y una página de aceptación.

| Etapa | Nombre | Fase | Resultado |
| --- | --- | --- | --- |
| 14 | Bases de datos y reglas de calidad | 1. Profesionalización | Analizar la base de una empresa sin exportar a Excel |
| 15 | Flujos y automatización | 1. Profesionalización | Un proceso de limpieza que se repite solo |
| 16 | Catálogo, linaje y entregables | 1. Profesionalización | Un informe que un cliente puede comprobar |
| 17 | Notebook de Python y SQL | 2. Laboratorio | Análisis con código sobre las mismas tablas |
| 18 | Estadística de investigación | 2. Laboratorio | Hipótesis, método, supuestos, resultado y límites |
| 19 | Ciencia de datos | 2. Laboratorio | Experimentos que se comparan y modelos que se vigilan |
| 20 | BI avanzado y plantillas | 3. Inteligencia empresarial | Dashboards por área con comparación de periodos y alertas |
| 21 | Plataforma | 4. Plataforma empresarial | Copias, proyectos portables y datos de la web |
| 22 | Laboratorio inteligente | 5. Innovación | Investigación con IA que el usuario supervisa |
| 23 | Archivos comprimidos | 6. Competencias y asistentes | Un ZIP entra completo, con una sola decisión |
| 24 | Modelos de competencia | 6. Competencias y asistentes | La métrica, la validación y los modelos que pide una competencia |
| 25 | Plantilla del flujo de ML | 6. Competencias y asistentes | Un notebook completo de machine learning para cualquier tabla |
| 26 | Kaggle | 6. Competencias y asistentes | De la descarga de los datos al envío |
| 27 | Asistentes por MCP | 6. Competencias y asistentes | Un asistente trabaja en Datara y el usuario lo ve |
| 28 | Pasos de preparación completos | 7. Laboratorio completo | Preparar datos con el método que el analista elige |
| 29 | Laboratorio | 7. Laboratorio completo | El estado, las decisiones y las conclusiones en un lugar |
| 30 | Sugerencias que el analista modifica | 7. Laboratorio completo | Datara recomienda y el analista decide cómo |
| 31 | Laboratorio de modelos | 7. Laboratorio completo | Los modelos y los ajustes que el analista elige |
| 32 | Pronóstico y estadística avanzada | 7. Laboratorio completo | Proyecciones probadas y métodos de investigación |
| 33 | Salida a otras herramientas | 7. Laboratorio completo | Continuar en Power BI, Tableau, Excel, Python o R |

Los siete espacios de trabajo de la visión no son siete aplicaciones. Son las vistas actuales, que crecen con cada etapa: Data, SQL, Analyze, Notebook, Report, Flows y Deliver.

## 4. Etapa 14 — Bases de datos y reglas de calidad

Estado: terminada (2026-12-25). La prueba de cada criterio está en `docs/development/stage-14-acceptance.md`.

Objetivo: una persona se conecta a la base de su empresa, trae solo lo que necesita y sabe si los datos son correctos.

**Alcance**

- Conexiones a PostgreSQL, MySQL y MariaDB, SQL Server y Oracle.
- Un gestor de conexiones que todos los proyectos usan.
- Lista de tablas y vistas, y consulta SQL directa con vista previa.
- Actualización completa, solo filas nuevas, o filas nuevas y cambiadas.
- Reglas de calidad por tabla: sin vacíos, sin repetidos, rango, lista de valores, patrón, número de filas, columnas y fecha reciente.
- Una regla puede detener un refresco. En ese caso, la versión anterior sigue en uso.

**Fuera de alcance**

- Escribir en la base de datos.
- Autenticación con Microsoft Entra, Kerberos o wallets de Oracle.
- Túneles SSH.
- BigQuery, Snowflake, REST y Google Sheets. Van en la Etapa 21.

**Reglas**

- La contraseña está solo en el almacén de credenciales del sistema operativo. Ningún comando la devuelve.
- Datara ejecuta una sola consulta de lectura por petición, en una transacción que siempre termina con `ROLLBACK`.
- Por defecto, la conexión se cifra y Datara comprueba el certificado. El usuario puede cambiarlo, y la pantalla dice el riesgo.
- Los datos van de la base al computador del usuario. No pasan por otro servicio.
- Una carga incremental lee desde el valor más alto de una columna. Con una clave, una fila nueva reemplaza a la anterior.
- Una carga incremental no ve las filas que la base borró. La pantalla lo dice.
- Una regla de calidad no cambia los datos. Cuenta las filas que fallan y muestra ejemplos.

**Criterios de aceptación**

1. Importar una tabla y una consulta de cada una de las cuatro bases, con texto, número, decimal, fecha, hora y vacíos.
2. Rechazar una consulta que cambia datos.
3. Ver un mensaje útil con una contraseña incorrecta, un servidor que no responde y un certificado que no es de confianza.
4. Refrescar con filas nuevas y cambiadas, y obtener el mismo resultado que una carga completa.
5. Aplicar otra vez los pasos de limpieza después de cada refresco.
6. Detener un refresco con una regla y conservar la versión anterior.
7. Borrar una conexión y su contraseña. Las tablas que usó siguen en el proyecto.

## 5. Etapa 15 — Flujos y automatización

Estado: terminada (2026-12-25). Pruebas en `docs/development/stage-15-acceptance.md`.

Objetivo: un proceso de limpieza que se repite solo, en el orden correcto, y que dice qué pasó.

**Alcance**

- Un refresco sigue las dependencias: primero los orígenes, después las tablas que los usan.
- Una vista **Flow** con los orígenes, las tablas, sus dependencias y el resultado del último refresco.
- Tres intentos cuando el servidor no responde.
- Un registro por tabla: hora, duración, filas, intentos, resultado y columnas que cambiaron.
- Un refresco programado por proyecto: cada cierto tiempo, o a una hora de días elegidos.

**Fuera de alcance**

- Refrescar con Datara cerrado. Al abrir, Datara ejecuta una vez el refresco que faltó.
- Avisos por correo o por mensajes.

**Reglas**

- Refrescar una tabla también calcula otra vez las tablas que la usan. Esas tablas no leen de nuevo su origen.
- Si una tabla falla, las tablas que dependen de ella no se calculan. Las demás siguen.
- Un proyecto tiene un solo refresco a la vez.
- Una contraseña incorrecta no se reintenta, porque el servidor puede bloquear la cuenta.
- Si los datos no cambiaron, Datara no crea otra versión.
- Datara borra solo las versiones que hizo un refresco programado, y conserva las últimas diez.

**Criterios de aceptación**

1. Refrescar todas las tablas da el mismo resultado con cualquier orden de creación.
2. Un servidor que responde en el segundo intento completa el refresco, y el registro muestra dos intentos.
3. Una contraseña incorrecta tiene un solo intento.
4. Una tabla que falla no detiene las tablas que no dependen de ella.
5. El registro muestra una columna nueva, una columna borrada y un tipo que cambió.
6. Un refresco programado se ejecuta a su hora. Si Datara estaba cerrado, se ejecuta una vez al abrir.
7. Un refresco sin cambios no crea una versión. Una versión que hizo el usuario nunca se borra.

## 6. Etapa 16 — Catálogo, linaje y entregables

Objetivo: que otra persona entienda cada dato, y que el resultado se pueda entregar a un cliente o a un jefe.

**Alcance**

- Un diccionario de datos: una descripción para cada tabla y cada columna.
- Reconocimiento de datos personales: correo, teléfono, documento, tarjeta, dirección IP, nombre de persona, dirección y fecha de nacimiento.
- Un paso que oculta datos personales con códigos o con asteriscos.
- El origen de cada columna, y las medidas y los gráficos que la usan.
- Un informe con portada, objetivo, resultados, conclusiones, método, límites, fuentes y diccionario.
- Exportación a PowerPoint, además de HTML y PDF.

**Fuera de alcance**

- Permisos por usuario. Datara tiene un solo usuario.
- Exportar a Word. El archivo HTML se abre en Word.
- Cifrar los archivos del proyecto. Windows lo hace con BitLocker.

**Reglas**

- Los valores de una columna con datos personales nunca se envían a un proveedor de IA.
- El usuario puede corregir el reconocimiento: marcar una columna o quitar la marca.
- El mismo valor da el mismo código en todas las tablas del proyecto. Así las relaciones siguen válidas.
- El paso no cambia el origen. Los valores originales siguen en el equipo del usuario, y Datara lo dice.
- El método y las fuentes del informe salen de los pasos reales. El usuario no los escribe.

**Criterios de aceptación**

1. Una descripción aparece en el diccionario, en la lista de campos y en el informe.
2. Datara reconoce los ocho tipos de dato personal con nombres de columna en español y en inglés.
3. La información que se envía a la IA no contiene valores de una columna personal.
4. Dos tablas con la misma columna oculta con códigos se pueden unir. Un refresco oculta también las filas nuevas.
5. Cada columna muestra su origen y sus usos.
6. El HTML, el PDF y el PowerPoint tienen portada, resultados, método, límites y fuentes.
7. PowerPoint abre el archivo sin reparar, y los textos y las tablas se pueden editar.

## 7. Etapa 17 — Notebook de Python y SQL

Objetivo: analizar con código las mismas tablas que usan los botones, y devolver el resultado al proyecto.

**Alcance**

- Una vista **Notebook** con uno o más notebooks por proyecto y celdas de Python, SQL y texto.
- Un proceso de Python por proyecto, que conserva las variables entre celdas. Se puede parar y reiniciar.
- La función `table("ventas")` lee la versión actual de una tabla del proyecto.
- Una celda SQL usa el mismo motor que la vista SQL. Su resultado queda en una variable de Python.
- Los resultados: textos, tablas, gráficos de matplotlib y errores con su línea.
- Un panel con las variables. Una tabla de Python se guarda como tabla del proyecto.
- Abrir un archivo `.ipynb`. Exportar a `.ipynb`, `.py` y HTML.
- Instalar un paquete de PyPI para los notebooks.

**Fuera de alcance**

- Los comandos de IPython (`%` y `!`) y los controles interactivos.
- Una consulta SQL sobre una variable de Python que no es tabla del proyecto.
- El registro de experimentos. Es de la Etapa 19.

**Reglas**

- Datara nunca ejecuta una celda sin una acción del usuario. Abrir un proyecto o un archivo no ejecuta código.
- El código se ejecuta con los permisos del usuario. La pantalla lo dice antes de abrir un notebook de otra persona.
- Un paquete del usuario no cambia los paquetes que usan las estadísticas y los modelos.
- Una celda que cambió después de su ejecución lo indica. **Reiniciar y ejecutar todo** demuestra que el resultado se repite.
- El proceso no abre un puerto de red.

**Criterios de aceptación**

1. Una variable de una celda se puede usar en otra. Reiniciar la borra.
2. `table()` da la versión actual, también después de una limpieza en la vista Data.
3. Un ciclo sin fin se para sin perder las variables.
4. Un proceso que termina de forma inesperada da un mensaje claro, y la celda siguiente funciona.
5. Un DataFrame guardado aparece como tabla y sirve para un gráfico. Guardarlo otra vez actualiza la misma tabla.
6. El archivo `.ipynb` exportado se abre en Jupyter y da los mismos resultados.
7. Un paquete que el usuario instala no cambia las versiones del entorno de Datara.

## 8. Etapa 18 — Estadística de investigación

Objetivo: responder una pregunta con un método que otra persona puede revisar y repetir.

**Alcance**

- El usuario elige una pregunta, no el nombre de una prueba. Datara elige el método y explica el motivo. El usuario puede cambiarlo.
- Preguntas nuevas: dos medidas de la misma fila, relación entre dos números, qué cambia un resultado de sí o no, experimento A/B, tiempo hasta un suceso y probabilidad de llegar a una meta.
- Cada resultado guarda la hipótesis del usuario, la hipótesis de la prueba, el método, los supuestos, el tamaño de efecto con su intervalo y los límites.
- La regresión lineal y la logística aceptan categorías.
- Comparaciones por pares después de una prueba con más de dos grupos.
- Una calculadora del número de filas que necesita un experimento A/B.
- Un aviso cuando el usuario hace muchas pruebas, con la corrección de Holm.
- Gráficos: grupos, relación, supervivencia y simulación.
- Una simulación repite el mismo pronóstico desde fechas anteriores. Si el error real es mayor, el rango es más ancho.

**Métodos**

| Pregunta | Método automático | Alternativa |
| --- | --- | --- |
| Diferencia entre grupos | t de Welch o ANOVA de Welch | Mann-Whitney o Kruskal-Wallis |
| Antes y después | t pareada | Wilcoxon |
| Relación entre números | Pearson | Spearman, Kendall |
| Relación entre categorías | Chi-cuadrado | Fisher, si la tabla es de 2 × 2 y tiene pocos datos |
| Qué cambia un número | Regresión lineal | — |
| Qué cambia un sí o no | Regresión logística | — |
| Experimento A/B | Dos proporciones o t de Welch | — |
| Tiempo hasta un suceso | Kaplan-Meier y log-rank | — |
| Probabilidad de una meta | Simulación con Holt-Winters | — |

**Fuera de alcance**

- La inferencia causal con datos que no son de un experimento.
- El análisis de componentes principales. Es de la Etapa 19.
- Los experimentos A/B con más de dos variantes.

**Reglas**

- Un resultado nunca dice que una diferencia es una causa, excepto en un experimento A/B.
- Un valor p pequeño con un efecto pequeño se describe como un efecto pequeño.
- Un resultado sin diferencia dice qué diferencia podía encontrar la prueba con esas filas.
- Un supuesto que no se cumple aparece en el resultado, no solo en la documentación.
- Los análisis guardados con una versión anterior siguen visibles.

**Criterios de aceptación**

1. Con datos simétricos, Datara compara las medias. Con datos muy asimétricos, compara los rangos. Las dos veces explica el motivo.
2. Los resultados son iguales a los de SciPy y statsmodels con los mismos datos.
3. Cada resultado tiene método, supuestos, efecto y límites. El informe los recibe.
4. Un experimento A/B con un reparto desigual avisa que el experimento puede tener un error.
5. La regresión logística da la razón de probabilidades de cada columna y no falla con categorías.
6. La supervivencia cuenta las filas que no tuvieron el suceso y no las elimina.
7. La simulación da la probabilidad de llegar a una meta.
8. La calculadora da el mismo número que la fórmula estándar de dos proporciones.

## 9. Etapa 19 — Ciencia de datos

Objetivo: saber si un modelo sirve, por qué decide así y cuándo deja de servir.

**Alcance**

- Curvas ROC y PR para un resultado de dos valores. El usuario mueve el límite de decisión y ve los aciertos, las alarmas falsas y los casos perdidos. Con el costo de cada error, Datara propone el límite.
- La búsqueda de ajustes es opcional. Datara prueba hasta 30 combinaciones de cada algoritmo con validación cruzada.
- La explicación de una predicción: cuánto suma o resta cada columna, con valores de Shapley.
- La comprobación de un modelo con datos posteriores: el resultado actual, el del entrenamiento y las columnas que cambiaron.
- El registro de experimentos: una tabla con los modelos, sus datos, sus ajustes y su resultado. Un experimento se puede repetir.
- Un aviso cuando el modelo memoriza las filas de entrenamiento.
- Una pregunta nueva en estadística: qué columnas cambian juntas (componentes principales).

**Fuera de alcance**

- La biblioteca `shap`. Necesita un compilador grande. Datara calcula los valores de Shapley con filas de ejemplo.
- Las redes neuronales y los modelos de imagen o de texto.
- La publicación de un modelo como servicio web.

**Reglas**

- Las filas de prueba no participan en la comparación ni en la búsqueda de ajustes.
- La suma de los aportes de una explicación es igual a la predicción.
- Datara marca el mejor experimento solo entre modelos con las mismas filas de prueba.
- Una comprobación con filas que el modelo ya conocía lo dice.
- Un cambio pequeño en pocas filas no es un aviso, porque puede ser azar.

**Criterios de aceptación**

1. La curva ROC da el mismo AUC que scikit-learn. El límite cambia los cuatro números de la tabla.
2. Con costos distintos, el límite propuesto tiene el costo menor de la curva.
3. La búsqueda de ajustes no termina con un modelo peor que el de los ajustes normales. Una diferencia dentro del error de la validación cruzada no cuenta.
4. Los aportes de una explicación suman la predicción. Con un modelo lineal, son iguales a los valores exactos.
5. Con datos iguales, la comprobación no avisa. Con una columna que cambió, la nombra.
6. Con fecha, la comprobación usa solo las filas posteriores al entrenamiento.
7. El registro compara solo modelos con las mismas filas de prueba, y repite un experimento.
8. Los componentes principales son iguales a los de scikit-learn.
9. Los modelos de una versión anterior siguen visibles y predicen.

## 10. Etapa 20 — BI avanzado y plantillas

Objetivo: que un analista responda "¿cómo vamos frente al año anterior, por qué y dónde?" sin escribir fórmulas.

**Alcance**

- Jerarquías en el eje de un gráfico, por ejemplo año, trimestre, mes y día, o categoría y producto. El usuario abre una marca para ver su nivel siguiente, pasa todo el gráfico al nivel siguiente y vuelve.
- Una matriz con varias filas muestra subtotales, y el usuario cierra o abre cada grupo.
- La selección de una marca se puede abrir en otra página del informe (drill-through).
- Comparación con el mismo periodo del año anterior en columnas, barras, líneas, áreas, tablas y KPI. El KPI también compara con el periodo anterior.
- Un mapa del mundo que funciona sin conexión: países con color, o puntos con latitud y longitud.
- Un embudo con varias medidas, por ejemplo impresiones, clics y ventas.
- Alertas en tarjetas, medidores y KPI. Datara las comprueba con cada cambio de los datos y las muestra en todas las vistas.
- Plantillas de ventas, finanzas, marketing, operaciones y personal. Datara propone la columna de cada dato y crea las medidas, las páginas y los filtros.

**Fuera de alcance**

- Mapas de departamentos, estados o ciudades. Para ellos sirven la latitud y la longitud.
- Mosaicos de mapas de un servicio web. Necesitan conexión y envían datos a otra empresa.
- Avisos por correo e informes periódicos con Datara cerrado. Son parte de la plataforma.
- Tooltips con otros valores y gráficos dentro de un tooltip.

**Reglas**

- La comparación usa las mismas fechas. Si el último periodo no está completo, el periodo anterior termina en el mismo día.
- Un periodo sin datos anteriores no muestra un cambio. Datara no lo cambia por cero.
- Los filtros de fecha se mueven con la comparación. Los demás filtros son iguales.
- Un subtotal es una pregunta nueva a los datos, no la suma de las filas visibles.
- El mapa dice qué lugares no reconoce.
- Una plantilla crea medidas y páginas normales. El usuario puede cambiar todo.
- Una plantilla no crea un visual para un dato que la tabla no tiene.

**Criterios de aceptación**

1. Un gráfico con año, trimestre y mes baja hasta los meses de un trimestre y vuelve. Los totales de los niveles son iguales.
2. Los subtotales de una matriz son iguales a los de una consulta SQL, también con una medida que es una división.
3. La selección de una marca abre otra página con ese filtro, y el usuario vuelve a la página inicial.
4. El cambio frente al año anterior es igual al de una consulta SQL, con y sin un filtro de año.
5. Con un último mes incompleto, la comparación usa los mismos días y lo dice.
6. El mapa reconoce nombres de países en español y en inglés, y códigos ISO. Nombra los que no reconoce.
7. Una alerta aparece en todas las vistas cuando un refresco cruza su límite.
8. Cada plantilla crea un informe sin errores con una tabla de su área, y con el mínimo de columnas.
9. Los informes de versiones anteriores se abren sin cambios.

## 11. Etapa 21 — Plataforma

Objetivo: que un proyecto no dependa de un equipo, y que los datos de la web entren como un archivo más.

**Alcance**

- Un proyecto completo en un archivo `.dtr`: tablas con todas sus versiones, pasos, modelo, informe, notebook, análisis, reglas y diccionario. Otra persona lo abre en su equipo.
- Copia de todos los proyectos en una carpeta.
- Copia diaria de la base de metadatos. Si la base está dañada al abrir, Datara usa la última copia, guarda el archivo dañado y lo dice.
- Archivos JSON, JSON por líneas y texto delimitado con extensión `.txt`.
- Datos de una dirección web: un archivo, la respuesta JSON de un servicio o una hoja de Google compartida con un enlace. Un refresco lee la dirección otra vez.

**Fuera de alcance**

- Actualizaciones firmadas. Necesitan una clave privada que solo el dueño del proyecto debe crear y guardar.
- BigQuery y Snowflake. Son servicios de pago y no se pueden probar sin una cuenta.
- Direcciones que piden una clave o una sesión. El notebook puede leerlas.
- Usuarios, permisos y trabajo de varias personas en el mismo proyecto.

**Reglas**

- Un archivo `.dtr` puede venir de otra persona. Datara no ejecuta nada de su contenido y rechaza un archivo dañado o con rutas extrañas.
- Los modelos entrenados no van en el archivo, porque un modelo guardado puede ejecutar código. Van sus resultados, y el usuario los entrena de nuevo.
- El archivo no contiene contraseñas, claves ni el nombre de la carpeta del usuario.
- Abrir un archivo crea siempre un proyecto nuevo. Nunca cambia otro proyecto.
- Datara lee una dirección web solo cuando el usuario la escribe o pide un refresco.

**Criterios de aceptación**

1. Un proyecto guardado y abierto de nuevo tiene los mismos valores en todas las tablas, versiones y visuales.
2. El proyecto se puede abrir dos veces, y un cambio en una copia no cambia la otra.
3. Un archivo cortado, con un archivo cambiado o con una ruta fuera del proyecto da un mensaje claro y no deja restos.
4. La copia de todos los proyectos crea un archivo para cada uno.
5. Con la base de metadatos dañada, Datara abre los proyectos de la última copia y lo dice.
6. Un JSON con registros anidados da una tabla con una columna para cada dato. Un código como `05001` conserva sus ceros.
7. Una dirección web entra como tabla, y el refresco trae los datos nuevos con los mismos pasos.
8. Una página web que no es un archivo de datos da un mensaje que explica la causa.

## 12. Etapa 22 — Laboratorio inteligente

Objetivo: que el usuario investigue una pregunta con ideas que él aprueba y con resultados que Datara calcula.

**Alcance**

- Herramienta **Research** en la vista Analyze. El usuario escribe una pregunta sobre una tabla.
- Ideas sin IA: Datara propone hipótesis con el papel de cada columna. Si la pregunta nombra una columna, las ideas usan esa columna.
- Ideas con IA, opcional: el modelo propone hipótesis con su método, consultas SQL y código de Python. Después de un resultado, el modelo puede proponer ideas nuevas.
- Datara comprueba cada idea con la tabla antes de mostrarla. Una idea con error queda fuera con su causa, y el modelo la puede corregir.
- El usuario selecciona las ideas y Datara ejecuta las pruebas. Cada prueba guarda la hipótesis antes del resultado.
- Un veredicto por hipótesis, con la corrección para todas las pruebas de la tabla.
- Conclusiones con IA, opcionales, con cada número comprobado en los resultados.
- Una nota en el informe con todas las hipótesis, también las que los datos no apoyan.

**Fuera de alcance**

- Un agente que ejecuta pasos sin el usuario.
- Ejecución automática de código de Python que escribió un modelo.
- Hipótesis sobre dos tablas a la vez. El usuario puede unir las tablas primero.
- Pronóstico, simulación y supervivencia como ideas. Están en la herramienta Statistics.

**Reglas**

- La IA propone, Datara calcula y el usuario valida. Nada se ejecuta sin una selección del usuario, excepto la comprobación de una consulta SQL en el equipo.
- El código de Python va a una celda del notebook. El usuario la lee y la ejecuta.
- El modelo recibe el resumen de la tabla y los resultados de las pruebas. No recibe filas, ni el resultado de una consulta SQL, ni valores de columnas con datos personales.
- El veredicto dice si hay una relación. No dice que una cosa causa la otra, y pide al usuario que lea la dirección.
- Sin clave y sin conexión, la herramienta funciona con las ideas de Datara.

**Criterios de aceptación**

1. Con un CSV recién importado y sin IA, el usuario recibe hipótesis, las ejecuta y lee un veredicto para cada una.
2. Una pregunta que nombra una columna cambia las ideas.
3. Una idea de la IA con una columna que no existe, o con un SQL que no funciona, queda fuera con su causa.
4. Una hipótesis cierta en los datos de prueba da una relación. Una hipótesis falsa no la da.
5. El código de Python llega al notebook y no se ejecuta.
6. Una conclusión con un número que no está en los resultados no aparece como comprobada.
7. Los valores de una columna con datos personales no salen del equipo.
8. La nota del informe tiene todas las hipótesis que el usuario probó, con su método y su límite.

## 13. Etapa 23 — Archivos comprimidos

Objetivo: importar todos los datos de un ZIP sin descomprimirlo a mano.

**Alcance**

- Un archivo `.zip` entra por el mismo botón y por arrastre. Datara muestra los archivos que sabe leer, y el usuario selecciona cuáles importa.
- Con varios archivos, **Import all** importa los que faltan con la configuración que Datara encuentra en cada uno.
- Dos archivos con el mismo nombre en carpetas distintas reciben el nombre de su carpeta, por ejemplo `train_VS` y `test_VS`.
- Los archivos de texto `.data`, `.dat` y `.test`, y las columnas separadas por espacios.
- El texto `?` es un vacío.

**Fuera de alcance**

- Otros formatos: RAR, 7z y TAR. Un ZIP con contraseña y un ZIP dentro de otro.
- Leer otra vez el ZIP en un refresco. El refresco lee la copia del proyecto.

**Reglas**

- Datara no usa la ruta que un ZIP trae para sus archivos. Un archivo nunca sale de la carpeta del proyecto.
- Un archivo que ocupa más de lo que el ZIP declara detiene la lectura.

**Criterios de aceptación**

1. Un ZIP con dos carpetas y nombres iguales da una tabla por archivo, con nombres distintos.
2. Una ruta con `..` en el ZIP no escribe fuera de la carpeta del proyecto.
3. Un ZIP con contraseña, dañado o sin datos da un mensaje útil y no deja restos.
4. Un archivo separado por espacios, sin nombres de columnas y con `?` da los tipos correctos.

## 14. Etapa 24 — Modelos de competencia

Objetivo: elegir un modelo con la misma regla que lo va a calificar.

**Alcance**

- La métrica es una opción. Clasificación: exactitud, F1, AUC, log loss y exactitud balanceada. Número: R², error absoluto medio, RMSE y RMSLE.
- Una columna de grupo, por ejemplo el paciente. Las filas de un grupo nunca están a la vez en el entrenamiento y en la prueba.
- Más algoritmos: Extra Trees, vecinos cercanos, SVM y Naive Bayes. XGBoost, LightGBM y CatBoost si el usuario los instala.
- Una mezcla de los mejores modelos, si es mejor que cada uno.
- Una pregunta nueva: el riesgo de un suceso, con filas que todavía no lo tienen (Cox y árboles, con índice C).
- La diferencia entre el resultado de entrenamiento y el de validación de cada modelo.
- Hasta 1000 columnas.
- Las predicciones fuera de muestra se pueden guardar como tabla.

**Fuera de alcance**

- Las redes neuronales y los modelos de imagen o de texto.
- Una métrica escrita por el usuario en los botones. Va en el notebook.

**Reglas**

- Datara propone la métrica. El usuario la puede cambiar.
- La comparación, la búsqueda de ajustes y el resultado usan la misma métrica.
- Un modelo complejo gana solo si su ventaja es mayor que el error de la validación.

**Criterios de aceptación**

1. Cada métrica da el mismo número que scikit-learn, y el índice C el de una implementación directa.
2. Con una columna de grupo, ningún grupo está en las dos partes.
3. Con datos de una verdad conocida, el modelo de riesgo ordena mejor que el azar, y los censurados cuentan.
4. Sin los paquetes opcionales, los otros modelos funcionan igual.
5. Los modelos de una versión anterior siguen visibles y predicen.

## 15. Etapa 25 — Plantilla del flujo de ML

Objetivo: hacer el proyecto completo de machine learning de un curso o de una competencia sin escribir el código desde cero.

**Alcance**

- **New from a template** en el notebook. El usuario selecciona la tabla, la tabla de prueba (opcional), la columna que predice, las columnas que no usa y la métrica.
- El notebook sigue CRISP-DM: carga, vacíos y balance, gráficos, componentes principales, preparación, comparación de modelos con la diferencia entre entrenamiento y validación, curvas de aprendizaje, evaluación en la prueba, matrices de confusión, importancia, búsqueda aleatoria, Optuna con penalización, stacking, explicación, archivo del modelo y conclusiones.
- Los paquetes opcionales (XGBoost, LightGBM, CatBoost, Optuna, imbalanced-learn y SHAP) se instalan con un botón. Sin ellos, las celdas usan lo que hay.
- `log_model(...)` en el notebook guarda un resultado en **Experiments**.

**Reglas**

- La preparación se ajusta solo con las filas de entrenamiento de cada parte de la validación cruzada.
- La tabla de prueba no elige el modelo. El notebook lo dice.
- El notebook no tiene claves. Las conclusiones usan los números calculados.

**Criterios de aceptación**

1. El notebook corre completo, sin cambios, con una clasificación de dos valores, una de varias clases y un número.
2. Corre sin los paquetes opcionales y con ellos.
3. El mismo archivo corre fuera de Datara.

## 16. Etapa 26 — Kaggle

Objetivo: trabajar una competencia de tablas de principio a fin.

**Alcance**

- La clave de Kaggle del usuario, en el almacén de credenciales de Windows.
- Descargar los datos de una competencia o de un dataset e importarlos.
- Comprobar un envío con el archivo de ejemplo: columnas, identificadores, vacíos y repetidos. Escribir el CSV.
- Enviar el archivo, o subir el notebook si la competencia lo exige, y ver los puntajes.
- Exportar un notebook que lee `/kaggle/input` sin cambios.
- Un proyecto se puede marcar como privado. Entonces solo usa la IA del computador.

**Reglas**

- Datara envía algo a Kaggle solo cuando el usuario lo confirma.
- El usuario acepta las reglas de la competencia en la página de Kaggle. Datara no las acepta por el usuario.

**Criterios de aceptación**

1. Un envío con un identificador que falta, repetido o vacío da un mensaje con la causa y no se escribe.
2. El notebook exportado corre con la estructura de carpetas de Kaggle.
3. Un proyecto privado rechaza OpenRouter y Anthropic en el motor, no solo en la pantalla.
4. La clave no está en ningún archivo ni en ninguna respuesta.

## 17. Etapa 27 — Asistentes por MCP

Objetivo: pedir a un asistente, por ejemplo Claude, que trabaje en Datara mientras el usuario lo ve.

**Alcance**

- Un servidor MCP dentro de la aplicación. `datara-desktop.exe mcp` conecta el asistente con la ventana abierta.
- Herramientas: proyectos, importación, tablas, perfil, filas, SQL, pasos de limpieza, estadística, modelos, notebook y exportación.
- La opción **Let an assistant use Datara**, apagada al inicio, con la lista de lo que el asistente hizo.

**Reglas**

- El servidor no abre un puerto de red. Usa una tubería con nombre que solo acepta procesos del mismo usuario.
- Un proyecto privado no entrega filas ni valores al asistente.
- Ninguna herramienta borra proyectos, tablas ni modelos, ni envía datos a internet.
- Cada cambio de una tabla es una versión nueva, y el usuario puede volver a la anterior.

**Criterios de aceptación**

1. Un cliente MCP lista las herramientas, importa un archivo, lo limpia y entrena un modelo.
2. Con la opción apagada, el asistente recibe un mensaje que dice cómo encenderla.
3. Un proyecto privado da solo la estructura de sus tablas.
4. La ventana muestra el cambio sin recargar.

## 18. Etapa 28 — Pasos de preparación completos

Objetivo: preparar los datos sin escribir código, con el método que el analista elige.

**Alcance**

- Llenar vacíos por grupo: media, mediana, valor frecuente, valor vecino o interpolación, con una o más columnas de grupo.
- Una columna de números puede ser un grupo con rangos, por ejemplo la edad en 0, 18, 30, 45 y 60.
- Una columna que marca las filas que Datara llenó.
- Valores lejanos con cuatro métodos (IQR, puntaje z, MAD, percentiles) y cuatro acciones (quitar la fila, limitar, dejar vacío, marcar), también por grupo.
- Pasos nuevos: tabla dinámica, cálculos sobre filas vecinas, rangos, códigos para categorías, escala, texto con patrón, muestra al azar y partes de una tabla.
- Dividir una tabla en varias: entrenamiento y prueba, por los valores de una columna o por una fecha.
- Orden por varias columnas. Uniones con varias claves, con todas las filas, o con las filas sin pareja, y el número de filas con pareja antes de aplicar.
- Agregar filas de otra tabla con columnas distintas, y una columna con el origen de cada fila.

**Reglas**

- Una receta de una versión anterior da el mismo resultado.
- Un paso con azar guarda su semilla. El resultado es igual cada vez.
- Editar un paso no pierde ninguna de sus opciones.

**Criterios de aceptación**

1. La media por edad y género llena cada vacío con la media de su grupo. Un grupo sin datos usa la media de la columna, o queda vacío.
2. Las partes de entrenamiento y prueba no comparten filas y suman la tabla completa.
3. Cada paso nuevo tiene un formulario, una frase que lo describe y una prueba del motor.
4. Abrir y guardar un paso sin cambios da el mismo paso.

## 19. Etapa 29 — Laboratorio

Estado: terminada (2026-12-29). Pruebas en `docs/development/stage-29-acceptance.md`.

Objetivo: que el proyecto se sienta como un laboratorio, con su estado, sus decisiones y sus conclusiones en un lugar.

**Alcance**

- Vista **Lab**: la pregunta, las fases del análisis con su estado, las próximas acciones, la bitácora y las conclusiones.
- Navegación por fases: preparar, analizar y concluir.
- Bitácora: cada decisión con su fecha, su autor y su motivo. El analista agrega notas. El informe puede incluirla.
- Los pasos sin aplicar se guardan con el proyecto y se pueden deshacer.
- Buscador de acciones con **Ctrl+K**, atajos y su lista.
- Contraste, foco y tamaños según WCAG 2.2 AA en los dos temas.

**Criterios de aceptación**

1. Cerrar y abrir el proyecto conserva los pasos sin aplicar y la bitácora.
2. El buscador abre una vista, una tabla o una acción solo con el teclado.
3. Los textos y los controles cumplen el contraste AA en los dos temas.
4. Un archivo `.dtr` lleva la bitácora, y un archivo anterior se abre.

## 20. Etapa 30 — Sugerencias que el analista modifica

Estado: terminada (2026-12-30). Pruebas en `docs/development/stage-30-acceptance.md`.

Objetivo: que Datara recomiende, explique y acepte el cambio del analista en la misma sugerencia.

**Alcance**

- Una sola tarjeta de sugerencia en todas las vistas: qué, por qué con los números de la columna, cómo, y la vista previa de las celdas antes y después.
- El analista cambia el método, los grupos y los valores dentro de la tarjeta. El motivo y la vista previa cambian con él.
- Datara propone columnas de grupo para un vacío y muestra cuánto explican de la columna.
- Aplicar, o descartar con un motivo. Las dos decisiones van a la bitácora, con la sugerencia original.

**Reglas**

- Nada cambia antes de la aprobación del analista.
- La tarjeta dice quién hizo la propuesta: Datara, la IA o el analista.

**Criterios de aceptación**

1. Datara propone la media, el analista la cambia por la media por edad y género en la tarjeta, ve la vista previa y la aplica.
2. La bitácora muestra la propuesta, el cambio y el motivo.
3. Una sugerencia de la IA se puede modificar igual.
4. Una sugerencia descartada no vuelve con los mismos datos.

## 21. Etapa 31 — Laboratorio de modelos

Estado: terminada (2026-12-30). Pruebas en `docs/development/stage-31-acceptance.md`.

Objetivo: que el analista elija qué modelos comparar y con qué ajustes.

**Alcance**

- Uno, varios o todos los algoritmos. Algoritmos nuevos: Lasso, Elastic Net, árbol de decisión, AdaBoost, red neuronal pequeña, análisis discriminante y combinación por capas.
- Ajustes a mano de cada algoritmo, número de partes de la validación y tamaño de la prueba.
- Preparación dentro del modelo: vacíos con mediana, media, vecinos o modelo iterativo, escala y categorías.
- Elegir otro candidato de la comparación.
- Segmentos con K-means, mezcla gaussiana, jerárquico o HDBSCAN. Filas raras con Isolation Forest, LOF o One-Class SVM, y su porcentaje.
- Gráficos de error, de calibración y del efecto de una columna.

**Criterios de aceptación**

1. Una comparación con tres algoritmos elegidos muestra solo esos tres.
2. Un ajuste hecho a mano aparece en el resultado y en el registro de experimentos.
3. La preparación aprende solo de las filas de entrenamiento.
4. Un modelo anterior sigue visible y predice.

## 22. Etapa 32 — Pronóstico y estadística avanzada

Estado: terminada (2026-12-30). La prueba de cada criterio está en `docs/development/stage-32-acceptance.md`.

Objetivo: proyectar con el mejor modelo probado, y cubrir los métodos que un analista usa en investigación.

**Alcance**

- Pronóstico con uno o varios modelos: último valor, estacional, tendencia, suavizado, ARIMA, Theta, componentes, árboles con rezagos y Croston.
- Datara prueba cada modelo en varios periodos pasados y muestra una tabla con el error. El analista elige otro.
- Periodo por hora, día, semana, mes, trimestre o año, estación, intervalo, periodos vacíos como cero, y series por grupo.
- El pronóstico se guarda como tabla.
- Métodos nuevos: ANOVA de dos factores, ANCOVA, medidas repetidas, Friedman, Poisson, regresión por cuantiles, modelo mixto, descomposición y estacionariedad de una serie, diferencias en diferencias, ajuste por propensión, RFM, cohortes y reglas de asociación.

**Reglas**

- La comparación de pronósticos usa solo periodos que el modelo no vio.
- Un método causal dice sus supuestos y qué no puede probar.

**Criterios de aceptación**

1. Una serie con estación da un modelo con estación en el primer lugar. El error es menor que el del último valor.
2. Los resultados son iguales a los de statsmodels, SciPy o scikit-learn con los mismos datos.
3. El pronóstico guardado sirve para un gráfico del informe.
4. Los análisis de una versión anterior siguen visibles.

## 23. Etapa 33 — Salida a otras herramientas

Objetivo: continuar el trabajo en otra aplicación sin hacerlo otra vez.

**Alcance**

- Proyecto de Power BI (`.pbip`) con las tablas, las relaciones y las medidas que tienen traducción a DAX.
- Fuente de datos de Tableau (`.tds`) con sus archivos.
- Un libro de Excel con todas las tablas y el diccionario.
- Código de los pasos en Python (pandas) y R. Informe en Quarto.
- Tablas en Stata, JSON, SQLite y Feather.

**Reglas**

- La exportación dice qué no tiene traducción. Datara no cambia un cálculo en silencio.
- Un proyecto privado se exporta solo a una carpeta del usuario, como siempre.

**Criterios de aceptación**

1. El código de Python da la misma tabla que Datara.
2. Los archivos de Power BI y Tableau tienen un formato válido, y las medidas sin traducción aparecen en una lista.
3. Cada formato se lee otra vez con los mismos valores.

## 24. Prueba final del producto

Datara está lista para trabajar cuando una persona completa estos escenarios sin otra aplicación:

| Escenario | Resultado | Etapa que lo completa |
| --- | --- | --- |
| Análisis de ventas | Importar, limpiar, analizar y entregar un informe | 16 |
| Análisis financiero | Rentabilidad, tendencias, presupuesto y proyección | 20 |
| Análisis de clientes | Segmentos (Machine learning), retención (supervivencia) y patrones (plantilla de ventas) | 20 |
| Análisis empresarial | Base SQL, dashboard y actualización | 14 |
| Investigación estadística | Hipótesis, prueba y documento | 18 |
| Ciencia de datos | Entrenar, evaluar y predecir | 19 |
| Automatización | Un proceso que se ejecuta de forma periódica | 15 |
| Consultoría | Varios clientes con proyectos portables | 21 |
