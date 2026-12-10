// Paints the right app theme from the very first frame (the full settings load a moment later).
// A separate file rather than an inline script, so the Content-Security-Policy can forbid inline code.
try { var t = localStorage.getItem("aura-ui-theme"); if (t === "light" || (t === "system" && matchMedia("(prefers-color-scheme: light)").matches)) { document.documentElement.classList.add("theme-light"); document.querySelector('meta[name="theme-color"]').setAttribute("content", "#f6f0e6"); } } catch (e) {}
