// Gorino Robot Battle — runs while the Console page is still loading.
//
// The game server points the robot's media addresses at itself as plain paths such as
// "/__lane/9101". Some Console code builds full URLs from them (new URL(...)), which needs
// an absolute address, so add this page's own origin. Using the page's origin keeps it
// right behind any HTTPS front end (Colab's port viewer, a tunnel) as well as on Wi-Fi.
for (const meta of document.querySelectorAll('meta[name$="-origin"]')) {
  if (meta.content.startsWith('/')) meta.content = location.origin + meta.content;
}
