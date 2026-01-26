<template>
    <div class="renderer">
        <div id="renderer-1"></div>
        <div id="teleport-1">
            <p>我是Teleport的容器</p>
        </div>
    </div>
</template>

<script setup lang="ts">
// import { init } from '../design/renderer/renderer-1.ts'
// import { init } from '../design/renderer/renderer-2.ts'
// import { init } from '../design/renderer/renderer-3.ts'
// import { init } from '../design/renderer/renderer-4.ts'
// import { init } from '../design/renderer/renderer-5.ts'
// import { init } from '../design/renderer/renderer-6.ts'
// import { init } from '../design/renderer/renderer-7.ts'
import { init } from '../design/renderer/renderer-8.ts'
import {onMounted, h} from "vue";
onMounted(() => {
    init()
})
</script>

<style scoped>
.renderer {
    min-height: 100px;
    border: 1px solid #213547;
}
</style>
