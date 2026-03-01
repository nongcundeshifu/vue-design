<script setup lang="ts">
import HelloWorld from './components/HelloWorld.vue'
import Renderer1 from "./components/Renderer-1.vue";
import {ref} from "vue";
import Test from "./components/Test.vue";
import RendererTest from "./components/RendererTest.vue";




const text = ref('hello world')


const index = ref(0)
let update = () => {
    console.log('点击')
}

function setUpdate() {
    update = () => {
        console.log('点击-newUpdate')
    }
    index.value++
}

const showHello = ref(true);

</script>

<template>
  <div>
    <a href="https://vite.dev" target="_blank">
      <img src="/vite.svg" class="logo" alt="Vite logo" />
    </a>
    <a href="https://vuejs.org/" target="_blank">
      <img src="./assets/vue.svg" class="logo vue" alt="Vue logo" />
    </a>
  </div>
<!--    <Test />-->
    <div> APP 组件 {{ Math.random() }}</div>
    <button @click="showHello = !showHello">切换hello组件</button>
  <HelloWorld msg="Vite + Vue" :onUpdate="update" v-if="showHello" >
      <div v-if="index === 0">index等于0</div>
      <div v-else>index大于0</div>
  </HelloWorld>
    <button @click="setUpdate">更新update函数</button>
    <input
        :value="text"
        @input="event => text = event.target.value">
<!--    <Renderer1 />-->
    <RendererTest />
</template>

<style scoped>
.logo {
  height: 6em;
  padding: 1.5em;
  will-change: filter;
  transition: filter 300ms;
}
.logo:hover {
  filter: drop-shadow(0 0 2em #646cffaa);
}
.logo.vue:hover {
  filter: drop-shadow(0 0 2em #42b883aa);
}
</style>
