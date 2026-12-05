import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://odonckers.github.io",
  base: "/remembrancer",
  trailingSlash: "always",
  integrations: [
    starlight({
      title: "Remembrancer",
      description: "Open-source memory for AI agents that repeats only what each listener may already know.",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/odonckers/remembrancer" }],
      customCss: ["./src/styles/tokens.css", "./src/styles/docs.css"],
      lastUpdated: false,
      components: { Head: "./src/components/Head.astro" },
      expressiveCode: { themes: ["github-dark-default", "github-light-default"] },
    }),
  ],
});
