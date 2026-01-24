<template>
    <div>
        更新随机数{{Math.random()}}
<!--        <div v-for="data in list" :key="data.id">-->
<!--            data name is {{data.name}}-->
<!--        </div>-->
<!--        <div>{{list}}</div>-->
<!--        <div>{{ list2[0] }}</div>-->
    </div>
</template>

<script setup lang="ts">
import {watchEffect} from "vue";
const props = defineProps<{
    list: { id: number; name: string }[]
    list2: number[]
}>()
const { list } = props

Reflect.set(window, 'props-1', props)

watchEffect(() => {
    // props.list
    console.log('触发TestChildren更新 props.list')
    console.log('对比props', props === Reflect.get(window, 'props-1'))
})

watchEffect(() => {
    console.log('触发TestChildren更新')
    const a = props
})

</script>

<style scoped>

</style>
