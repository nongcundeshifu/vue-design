<script setup lang="ts">
import { ref, watchEffect, getCurrentInstance } from 'vue'
import Item from "./Item.vue";

console.log(ref)

const currentInstance = getCurrentInstance()
console.log(currentInstance)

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

const show = ref(true)
function switchShow() {
    show.value = !show.value
    console.log(currentInstance)
}

</script>

<template>

  <div class="hello-world">
      <h1>{{ msg }}</h1>
      <h1>{{ Math.random() }}</h1>
      <button @click="switchShow">切换show</button>

      <div v-for="item in list" :key="item">
          <p>{{item}}</p>
      </div>

<!--      <div>-->
<!--          <section v-if="show">-->
<!--              <p>{{name}}</p>-->
<!--          </section>-->
<!--          <div v-else>-->
<!--              <p>{{name}}</p>-->
<!--          </div>-->
<!--      </div>-->

<!--      <div>-->
<!--          <section v-if="show">-->
<!--              <p>{{name}}</p>-->
<!--          </section>-->
<!--          <section v-else>-->
<!--              <div>-->
<!--                  <p>{{name}}</p>-->
<!--              </div>-->
<!--          </section>-->
<!--      </div>-->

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
