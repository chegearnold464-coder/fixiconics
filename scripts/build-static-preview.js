const fs = require("node:fs/promises");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const outputDirectory = path.join(projectRoot, "dist");
const backendBaseUrl = (process.env.BACKEND_URL || "https://fixiconics-api.onrender.com").replace(/\/+$/, "");
const publicFiles = [
  "app.js",
  "customer-dashboard.html",
  "customer-dashboard.js",
  "dashboard.css",
  "favicon.svg",
  "fundi-dashboard.html",
  "fundi-dashboard.js",
  "fundi-profile.js",
  "fundi-workshop.svg",
  "gallery.html",
  "gallery.js",
  "home.js",
  "index.html",
  "login.html",
  "login.js",
  "payments.html",
  "register.html",
  "register.js",
  "search-results.html",
  "service-catalog.js",
  "service.html",
  "service.js",
  "style.css",
  "verify-account.html",
  "verify-account.js",
];

async function buildPreview() {
  await fs.rm(outputDirectory, { recursive: true, force: true });
  await fs.mkdir(outputDirectory, { recursive: true });
  await Promise.all(publicFiles.map((file) =>
    fs.copyFile(path.join(projectRoot, file), path.join(outputDirectory, file))
  ));
  await fs.writeFile(
    path.join(outputDirectory, "_redirects"),
    `/api/* ${backendBaseUrl}/api/:splat 200\n`,
    "utf8"
  );

  console.log(`Built static site with ${publicFiles.length} public files and an API proxy.`);
}

buildPreview().catch((error) => {
  console.error("Could not build the static preview.", error);
  process.exitCode = 1;
});
