// Ambient module declaration for the bundled WebP images (the bundler resolves each to a URL).
declare module "*.webp" {
  const url: string;
  export default url;
}
