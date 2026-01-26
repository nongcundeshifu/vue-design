<script setup lang="ts">
import { ref, watchEffect, getCurrentInstance } from 'vue'
import Item from "./Item.vue";

console.log(getCurrentInstance())

const props = defineProps<{ msg: string, onUpdate: Function }>()
// const emit = defineEmits([])
//
//
// const count = ref(0)
//
// watchEffect(() => {
//     const v = count.value
//     console.log('触发count更新，update事件触发', v)
//     emit('update', v)
// })
//
// watchEffect(() => {
//     console.log('依赖了props.update事件的更新')
// })

const list = ref([0, 1])
const currentIndex = ref(0)

const name = ref('zhou-1')


</script>

<template>

  <div class="hello-world">
      <h1>{{ msg }}</h1>
      <h1>{{ Math.random() }}</h1>
      <h2>xxx</h2>

      <!--  <div class="card">-->
      <!--    <button type="button" @click="count++">count is {{ count }}</button>-->
      <!--  </div>-->

<!--      <div>currentIndex: {{currentIndex}}</div>-->
<!--      <template v-if="true">-->
<!--          <div class="test-1">test-1</div>-->
<!--          <div class="test-2">test-2</div>-->
<!--      </template>-->

      <slot></slot>

      <div class="test-3" v-if="currentIndex === 0">
          <Item />
      </div>

      <div class="test-2" v-if="currentIndex === 0">
          <div @click="name = 'zhou-2'">name: {{name}}</div>
          <div v-if="name === 'zhou-1'" class="div-1">{{name + '-1'}}</div>
          <div class="div-2">{{name + '-2'}}</div>
      </div>
<!--      <Item text="test" :clickFn="() => currentIndex = 3" />-->
      <div>
          <Item :text="item + ''" v-for="(item, index) in list" :clickFn="() => currentIndex = index" :key="index" />
      </div>

  </div>


</template>

<style>
.read-the-docs {
  color: #888;
}
.test-1 {
    color: #747bff;
}
</style>
