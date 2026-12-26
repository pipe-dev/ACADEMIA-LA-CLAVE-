/** Color de las barras del sistema (hora/batería y navegación): el mismo fondo que usa cada tema. */
export const SYSTEM_BAR_COLORS = { light: '#f8f9ff', dark: '#071322', zen: '#161719' } as const;

export function applySystemBarColor(darkMode: boolean, zenMode: boolean): void {
  const color = zenMode ? SYSTEM_BAR_COLORS.zen : darkMode ? SYSTEM_BAR_COLORS.dark : SYSTEM_BAR_COLORS.light;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', color);
}

/**
 * Corre en el <head>, antes del primer pintado: sin esto la app abre en claro y luego salta al tema elegido.
 * La etiqueta se crea aquí y no en el JSX porque React la duplicaría al ver que su color cambió.
 * El login tiene un único diseño claro, por eso el tema guardado solo se aplica en la app.
 */
export const SYSTEM_BARS_BOOT_SCRIPT = `(function(){
  var zen = false, dark = false;
  try {
    if (location.pathname === '/') {
      zen = localStorage.getItem('laclave_zen_mode') === 'true';
      dark = localStorage.getItem('laclave_dark_mode') === 'true';
    }
  } catch (e) {}
  var c = document.documentElement.classList;
  if (zen || dark) c.add('dark');
  if (zen) c.add('zen-mode');
  var m = document.createElement('meta');
  m.setAttribute('name', 'theme-color');
  m.setAttribute('content', zen ? '${SYSTEM_BAR_COLORS.zen}' : dark ? '${SYSTEM_BAR_COLORS.dark}' : '${SYSTEM_BAR_COLORS.light}');
  document.head.appendChild(m);
})();`;
