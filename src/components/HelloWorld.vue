<script setup lang="ts">
import { ref, watchEffect, getCurrentInstance } from 'vue'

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

</script>

<template>

  <div class="hello-world">
      <h1>{{ msg }}</h1>
      <h1>{{ Math.random() }}</h1>

      <!--  <div class="card">-->
      <!--    <button type="button" @click="count++">count is {{ count }}</button>-->
      <!--  </div>-->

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
