import path from 'node:path';
import { DefinePlugin } from 'webpack';
import type { Configuration } from 'webpack';

import { tsxRule } from './webpack.rules';
import { plugins } from './webpack.plugins';

export const rendererConfig: Configuration = {
  devtool: false,
  devServer: {
    host: '127.0.0.1',
    port: 5187,
  },
  module: {
    rules: [
      tsxRule,
      {
        test: /\.css$/,
        use: [
          { loader: 'style-loader' },
          {
            loader: 'css-loader',
            options: { importLoaders: 1 },
          },
          { loader: 'postcss-loader' },
        ],
      },
    ],
  },
  plugins: [
    ...plugins,
    new DefinePlugin({
      'process.env.NODE_ENV': JSON.stringify('production'),
    }),
  ],
  watchOptions: {
    ignored: ['**/.qoder/**', '**/out/**', '**/.webpack/**'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      react$: path.resolve(__dirname, 'node_modules/react/index.js'),
      'react/jsx-runtime$': path.resolve(
        __dirname,
        'node_modules/react/jsx-runtime.js',
      ),
      'react-dom$': path.resolve(__dirname, 'node_modules/react-dom/index.js'),
      'react-dom/client$': path.resolve(
        __dirname,
        'node_modules/react-dom/client.js',
      ),
    },
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
  },
};
