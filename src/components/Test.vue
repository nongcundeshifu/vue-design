<template>
    <div>
        更新随机数{{Math.random()}}
        <div>测试props更新</div>
        <div>{{name}}</div>
        <button @click="handle">更新list中第一个元素的name</button>
        <button @click="handle2">更新list2中第一个元素的name</button>
        <TestChildren :list="list" :list2="list2" />
    </div>
</template>

<script setup lang="ts">

import TestChildren from "./TestChildren.vue";
import {ref} from "vue";
const name = ref('测试')
const list = ref([
    {id: 1, name: '测试1'},
    {id: 2, name: '测试2'},
    {id: 3, name: '测试3'},
])

let list2 = [
    1,2,3
]

function handle() {
    list.value[0]!.name = '更新后的测试1'
}
function handle2() {
    list2 = [99]
    name.value = '更新name'

}

</script>

<style scoped>

</style>
