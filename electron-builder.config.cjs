const config = {
  appId: "app.eff1gy.arca",
  productName: "Eff1gy Arca",
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  directories: { output: "release", buildResources: "build" },
  asarUnpack: ["electron/checker/**"],
  files: ["dist/**", "electron/**", "eff1gy/electron/link.cjs", "eff1gy/electron/install.cjs", "eff1gy/electron/emulators.cjs", "eff1gy/electron/updates.cjs", "build/icon.png", "assets/logo.png", "package.json"],
  win: { target: ["nsis"], icon: "build/icon.png" },
  nsis: { oneClick: true, artifactName: "Arca-Setup.${ext}", perMachine: false, deleteAppDataOnUninstall: false },
  mac: { target: [{ target: "dmg", arch: ["universal"] }], icon: "build/icon.png", category: "public.app-category.utilities", identity: "-", hardenedRuntime: false },
  dmg: { artifactName: "Arca-mac.${ext}" },
  linux: { target: ["AppImage", "deb"], icon: "build/icon.png", category: "Utility", synopsis: "Pokemon storage that works with Eff1gy", maintainer: "graypfroot <368710366+graypfroot@users.noreply.github.com>" },
  appImage: { artifactName: "Arca-linux.${ext}" },
  deb: { artifactName: "Arca-ubuntu.${ext}" },
};

if (process.env.GITHUB_REPOSITORY) {
  const [owner, repo] = process.env.GITHUB_REPOSITORY.split("/");
  config.publish = [{ provider: "github", owner, repo, releaseType: "release" }];
}

module.exports = config;
