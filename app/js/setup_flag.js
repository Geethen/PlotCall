// setup.html uses settings.js for its functions; this stops it starting the app's
// config. Also the theme, before first paint, from the choice made in the app.
window.PLOTCALL_NO_BOOT = true;
try {
  if (localStorage.getItem('recover-labels:theme') === 'dark')
    document.documentElement.dataset.theme = 'dark';
} catch (e) { /* private mode */ }
