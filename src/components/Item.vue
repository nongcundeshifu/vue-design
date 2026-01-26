<template>
    <div @click="clickFn!()">
        {{text}} - {{ Math.random() }}
    </div>
</template>

<script setup lang="ts">
import { defineProps, onUpdated } from 'vue'
defineProps({
    text: String,
    clickFn: Function
})

onUpdated(() => {
    console.log('Item 组件更新了')
})
</script>

<style scoped>

</style>
