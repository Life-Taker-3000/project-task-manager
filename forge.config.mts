import type { ForgeConfig } from '@electron-forge/shared-types';
import path from 'node:path';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { WebpackPlugin } from '@electron-forge/plugin-webpack';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { mainConfig } from './webpack.main.config';
import { rendererConfig } from './webpack.renderer.config';
import { PRODUCT_NAME } from './src/shared/product';

const config: ForgeConfig = {
  outDir: process.env.PROJECT_TASK_MANAGER_OUT_DIR || 'out',
  packagerConfig: {
    asar: true,
    name: PRODUCT_NAME,
    electronZipDir: process.env.PROJECT_TASK_MANAGER_ELECTRON_ZIP_DIR,
    executableName: PRODUCT_NAME,
    appBundleId: 'com.xuzhou.local.projectmanager',
    appCategoryType: 'public.app-category.productivity',
    icon: path.resolve(__dirname, 'resources/icon.ico'),
    extraResource: [path.resolve(__dirname, 'resources/icon.png')],
    ignore: (file: string) => {
      if (!file) return false;
      if (!/^[/\\]\.webpack($|[/\\])/.test(file)) return true;
      return /[^/\\]+\.c?js\.map$/.test(file);
    },
  },
  rebuildConfig: {},
  makers: [new MakerSquirrel({}), new MakerZIP({}, ['win32'])],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new WebpackPlugin({
      port: 5187,
      devServer: { client: false, hot: false, liveReload: false },
      mainConfig,
      renderer: {
        config: rendererConfig,
        entryPoints: [
          {
            html: './src/index.html',
            js: './src/renderer.tsx',
            name: 'main_window',
            preload: { js: './src/preload.ts' },
          },
        ],
      },
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
