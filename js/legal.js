// The Privacy and Terms pages: use the app theme the reader chose (no inline scripts, for the CSP).
try {
  const t = localStorage.getItem("aura-ui-theme");
  if (t === "light" || (t === "system" && matchMedia("(prefers-color-scheme: light)").matches)) document.documentElement.classList.add("theme-light");
} catch { /* private mode */ }
