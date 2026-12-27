const fs = require("node:fs");
const path = require("node:path");
const {
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
  withDangerousMod,
} = require("@expo/config-plugins");

const EXTENSION_NAME = "MulticaLiveActivityExtension";
const SOURCE_DIR = path.join(__dirname, "live-activity");

const EXTENSION_INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>Multica Live Activity</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>XPC!</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`;

function appGroupId(bundleIdentifier) {
  return `group.${bundleIdentifier}.liveactivity`;
}

function extensionEntitlementsPlist(bundleIdentifier) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array>
    <string>${appGroupId(bundleIdentifier)}</string>
  </array>
</dict>
</plist>
`;
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/**
 * Expo config plugin adding iOS ActivityKit / WidgetKit Dynamic Island support.
 * Safe to run repeatedly on `expo prebuild` (idempotent).
 */
function withLiveActivity(config) {
  const bundleIdentifier = config.ios?.bundleIdentifier ?? "ai.multica.mobile";
  const groupId = appGroupId(bundleIdentifier);
  const extensionBundleId = `${bundleIdentifier}.LiveActivity`;

  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSSupportsLiveActivities = true;
    return mod;
  });

  config = withEntitlementsPlist(config, (mod) => {
    const existing = Array.isArray(mod.modResults["com.apple.security.application-groups"])
      ? mod.modResults["com.apple.security.application-groups"]
      : [];
    if (!existing.includes(groupId)) {
      mod.modResults["com.apple.security.application-groups"] = [...existing, groupId];
    }
    return mod;
  });

  config = withDangerousMod(config, [
    "ios",
    (mod) => {
      const iosDir = mod.modRequest.platformProjectRoot;
      const appDir = path.join(iosDir, mod.modRequest.projectName ?? "Multica");
      const extDir = path.join(iosDir, EXTENSION_NAME);

      // Native bridge files in the main app target
      for (const file of [
        "MulticaLiveActivityAttributes.swift",
        "MulticaLiveActivityModule.swift",
        "MulticaLiveActivityModule.m",
      ]) {
        copyFile(path.join(SOURCE_DIR, file), path.join(appDir, file));
      }

      // Widget extension files
      for (const file of [
        "MulticaLiveActivityAttributes.swift",
        "MulticaLiveActivityWidget.swift",
      ]) {
        copyFile(path.join(SOURCE_DIR, file), path.join(extDir, file));
      }

      fs.mkdirSync(extDir, { recursive: true });
      fs.writeFileSync(path.join(extDir, "Info.plist"), EXTENSION_INFO_PLIST, "utf8");
      fs.writeFileSync(
        path.join(extDir, `${EXTENSION_NAME}.entitlements`),
        extensionEntitlementsPlist(bundleIdentifier),
        "utf8",
      );

      return mod;
    },
  ]);

  config = withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const projectName = mod.modRequest.projectName ?? "Multica";

    // Avoid duplicating the extension target on repeated prebuilds.
    if (project.pbxTargetByName(EXTENSION_NAME)) {
      return mod;
    }

    // Add bridge source files to main app target.
    const mainTarget = project.getFirstTarget()?.uuid;
    const appGroupKey =
      project.findPBXGroupKey({ name: projectName }) ??
      project.findPBXGroupKey({ path: projectName }) ??
      project.getFirstProject().firstProject.mainGroup;
    if (mainTarget) {
      for (const file of [
        "MulticaLiveActivityAttributes.swift",
        "MulticaLiveActivityModule.swift",
        "MulticaLiveActivityModule.m",
      ]) {
        const filePath = `${projectName}/${file}`;
        if (!project.hasFile(filePath)) {
          project.addSourceFile(filePath, { target: mainTarget }, appGroupKey);
        }
      }
    }

    const target = project.addTarget(EXTENSION_NAME, "app_extension", EXTENSION_NAME, extensionBundleId);
    const extGroup = project.addPbxGroup(
      [
        "MulticaLiveActivityAttributes.swift",
        "MulticaLiveActivityWidget.swift",
        "Info.plist",
        `${EXTENSION_NAME}.entitlements`,
      ],
      EXTENSION_NAME,
      EXTENSION_NAME,
    );

    const rootGroupKey = project.getFirstProject().firstProject.mainGroup;
    project.addToPbxGroup(extGroup.uuid, rootGroupKey);

    project.addBuildPhase(
      [
        `${EXTENSION_NAME}/MulticaLiveActivityAttributes.swift`,
        `${EXTENSION_NAME}/MulticaLiveActivityWidget.swift`,
      ],
      "PBXSourcesBuildPhase",
      "Sources",
      target.uuid,
    );

    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);

    const configurations = project.pbxXCBuildConfigurationSection();
    for (const key of Object.keys(configurations)) {
      const cfg = configurations[key];
      if (!cfg || typeof cfg !== "object" || !cfg.buildSettings) continue;
      if (cfg.buildSettings.PRODUCT_NAME === `"${EXTENSION_NAME}"` || cfg.buildSettings.PRODUCT_NAME === EXTENSION_NAME) {
        cfg.buildSettings.INFOPLIST_FILE = `${EXTENSION_NAME}/Info.plist`;
        cfg.buildSettings.CODE_SIGN_ENTITLEMENTS = `${EXTENSION_NAME}/${EXTENSION_NAME}.entitlements`;
        cfg.buildSettings.PRODUCT_BUNDLE_IDENTIFIER = extensionBundleId;
        cfg.buildSettings.SWIFT_VERSION = "5.0";
        cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = "16.2";
        cfg.buildSettings.TARGETED_DEVICE_FAMILY = `"1,2"`;
        cfg.buildSettings.GENERATE_INFOPLIST_FILE = "NO";
        cfg.buildSettings.MARKETING_VERSION = config.version ?? "0.1.0";
        cfg.buildSettings.CURRENT_PROJECT_VERSION = "1";
        cfg.buildSettings.LD_RUNPATH_SEARCH_PATHS = `"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"`;
      }
    }

    return mod;
  });

  return config;
}

module.exports = withLiveActivity;
