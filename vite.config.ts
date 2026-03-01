import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Inspect from 'vite-plugin-inspect'
import vum from './plugin/rollup-plugin-vum'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), Inspect(), vum()],
  resolve: {
    alias: {
      '@': '/src',
    }
  }
})
