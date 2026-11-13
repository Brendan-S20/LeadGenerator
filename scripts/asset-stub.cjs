// Lets tsx scripts import modules that import images (site-chrome imports the
// brand lockup): an image import resolves to its path, as a bundler would give a URL.
for (const ext of [".png", ".webp", ".jpg", ".jpeg", ".svg", ".avif"]) {
  require.extensions[ext] = (m, filename) => {
    m.exports = { default: { src: filename, width: 0, height: 0 } };
  };
}
