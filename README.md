# 说明

实现类似vue框架的响应式系统、渲染器和编译器，支持自定义文件组件（.vum），用于学习参考

具体参考：src/design/下的目录

最终代码版本：

- 响应式系统：src/design/responsiveObjects/responsive-object-6.ts
- 渲染器：src/design/renderer/renderer-9.ts
- 编译器：src/design/compiler/compiler-4.ts 和 src/design/compiler/compilerScript.ts
- rollup插件：plugin/rollup-plugin-vum/index.ts

自定义文件组件（.vum）示例入口：src/design/test/main.ts

相关博客：

- [vue.js设计与实现-开始](https://www.ncdsf.com/2026/03/04/vue/vue.js设计与实现-开始/)
- [vue.js设计与实现-响应式](https://www.ncdsf.com/2026/03/04/vue/vue.js设计与实现-响应式/)
- [vue.js设计与实现-渲染器和组件](https://www.ncdsf.com/2026/03/06/vue/vue.js设计与实现-渲染器和组件/)
- [vue.js设计与实现-编译器](https://www.ncdsf.com/2026/03/06/vue/vue.js设计与实现-编译器/)
- [vue.js设计与实现-SFC编译](https://www.ncdsf.com/2026/03/07/vue/vue.js设计与实现-SFC编译/)
