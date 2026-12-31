# Kitchen Stock Control · 0.9.18

La rama `produccion` contiene la web para Netlify y Vercel. El catálogo, las cuentas y las funciones del servidor se administran por separado en Supabase. Este repositorio es público. Mantené las claves, archivos de respaldo y datos operativos fuera del repositorio.

## Configuración

| Campo | Valor |
| --- | --- |
| Rama | `produccion` |
| Directorio base | Raíz del repositorio. Dejar el campo vacío |
| Comando de compilación | `node build.mjs` |
| Directorio de publicación | `public` |
| Ruta de acceso | `/inventory-v09.html` |

El alojamiento debe proporcionar `KSC_ORIGIN` (origen HTTPS definitivo sin barra final) y `KSC_PUBLISHABLE_KEY` (clave publicable de Supabase). Ambos valores quedan visibles en el navegador. Las claves de administración y de correo pertenecen exclusivamente al servidor.

La compilación se ejecuta en un directorio limpio. Rechaza vistas previas, configuraciones incompletas y una carpeta `public` preexistente. Solo genera la página web. La raíz redirige a la ruta de acceso, que también usan las invitaciones y la recuperación de contraseña.

En Netlify, `KSC_ORIGIN` debe coincidir con la dirección principal del sitio. En Vercel, `vercel.json` desactiva los despliegues automáticos de esta rama para mantenerla separada del proyecto de pruebas. Si se elige Vercel en el futuro, se puede compilar en un proyecto de producción independiente y publicar manualmente. Antes de cambiar de dominio, sincronizar los borradores y revisar el origen permitido y los enlaces de autenticación en Supabase.

## Acceso en la versión 0.9.18

El inventario empieza vacío y se carga al validar el acceso. No se incluyen cantidades ni productos de ejemplo en el HTML. La compilación comprueba el origen, las referencias al servidor y el uso de la verificación de acceso.

El formulario «Solicitar acceso» usa una verificación de un solo uso que caduca a los 15 minutos. Si el envío es inmediato, el botón muestra «Verificando…» unos dos segundos. Solo una aprobación del administrador habilita el acceso. Si una pestaña conserva una versión anterior, cerrá el formulario y actualizá la página antes de volver a solicitar acceso.

El servidor y la página se actualizan juntos. El registro diario de conteos sigue disponible para los editores. Los cambios directos en verificaciones de stock y avisos quedan reservados al administrador. La publicación de la página y la privacidad del sitio se controlan por separado en el alojamiento.

## Verificación local

Con Node.js 22 o posterior y Python 3.11 o posterior, ejecutar en la raíz

```sh
python3 pruebas/verificar.py
node --test pruebas/password-visibility.mjs pruebas/access.mjs
```

Las pruebas usan valores ficticios y carpetas temporales. No realizan conexiones externas ni migraciones.
