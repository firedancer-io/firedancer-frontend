export default {
  multipass: true,
  // Inlined ?react icons share one DOM, so minified ids like "a" would collide across files.
  plugins: ["preset-default", "prefixIds"],
};
