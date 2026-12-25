import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "fs";
import path from "path";
import { parseReleaseDate } from "./shared/releaseInfo";

const root = import.meta.dirname;
const pkg = JSON.parse(fs.readFileSync(path.resolve(root, "package.json"), "utf-8")) as {
  version: string;
};
const releaseDate =
  parseReleaseDate(fs.readFileSync(path.resolve(root, "CHANGELOG.md"), "utf-8"), pkg.version) ?? "";

function e2eFirebaseStubPlugin(): Plugin {
  const stubFirebase = path.resolve(root, "e2e", "stubs", "firebase.ts");
  return {
    name: "e2e-firebase-stub",
    enforce: "pre",
    resolveId(source, importer) {
      if (
        source === "./firebase" &&
        importer &&
        importer.replace(/\\/g, "/").endsWith("/client/src/lib/useAuth.ts")
      ) {
        return stubFirebase;
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const isE2e = mode === "e2e";

  return {
    plugins: [react(), ...(isE2e ? [e2eFirebaseStubPlugin()] : [])],

    resolve: {
      alias: [
        ...(isE2e
          ? [
              { find: "@/lib/firebase", replacement: path.resolve(root, "e2e", "stubs", "firebase.ts") },
              { find: "@firebase/auth", replacement: path.resolve(root, "e2e", "stubs", "firebaseAuth.ts") },
            ]
          : []),
        { find: "@", replacement: path.resolve(root, "client", "src") },
        { find: "@shared", replacement: path.resolve(root, "shared") },
      ],
    },

    root: path.resolve(root, "client"),
    build: {
      outDir: path.resolve(root, "dist/public"),
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("firebase") || id.includes("@firebase")) return "vendor-firebase";
            if (id.includes("prism-react-renderer") || id.includes("prismjs")) return "vendor-prism";
            if (id.includes("@radix-ui")) return "vendor-radix";
            if (id.includes("@tanstack")) return "vendor-query";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (id.includes("react-dom") || id.includes("/react/") || id.includes("scheduler")) {
              return "vendor-react";
            }
            return undefined;
          },
        },
      },
    },
    publicDir: path.resolve(root, "public"),

    define: {
      "process.env": {},
      __APP_VERSION__: JSON.stringify(pkg.version),
      __APP_RELEASE_DATE__: JSON.stringify(releaseDate),
    },

    envPrefix: "VITE_",
  };
});
