// Runs before the page paints, so there is no flash of the wrong theme. Dark by default, like Folioscope.
const root = document.documentElement;
const apply = (theme) => {
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "light" ? "#f4f4f5" : "#09090b";
};
let saved = null;
try { saved = localStorage.getItem("theme"); } catch {}
apply(saved === "light" ? "light" : "dark");
addEventListener("DOMContentLoaded", () => {
  document.querySelector("#theme").addEventListener("click", () => {
    const next = root.dataset.theme === "light" ? "dark" : "light";
    apply(next);
    try { localStorage.setItem("theme", next); } catch {}
  });
});
