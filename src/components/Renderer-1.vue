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
// import { init } from '../design/renderer/renderer-8.ts'
// import { init } from '../design/renderer/renderer-9.ts'
import {onMounted, h} from "vue";
onMounted(() => {
    // init()
})
</script>

<style>
.renderer {
    min-height: 100px;
    border: 1px solid #213547;
    overflow: hidden;
}

/* 测试Transition动画组件 */
.v-enter-from, .v-leave-to {
    transform: translateX(200px);
    opacity: 0;
}
.v-enter-active, .v-leave-active {
    transition: all 0.5s ease-out;
}


/* 指定名称的动画类 */
.bottom-enter-from, .bottom-leave-to {
    transform: translateY(50px);
    opacity: 0;
}
.bottom-enter-active, .bottom-leave-active {
    transition: all 0.5s ease-out;
}


.outer-element {
    padding: 20px;
    background: #e3e3e3;
}
.inner-element {
    padding: 20px;
    background: #c7c7c7;
}

.bottom-enter-from .inner-element, .bottom-leave-to .inner-element {
    transform: translateX(200px);
    opacity: 0;
}
.bottom-enter-active .inner-element, .bottom-leave-active .inner-element {
    transition: all 0.5s ease-out;
}
.bottom-enter-active .inner-element {
    transition-delay: 0.5s;
}

.bottom-leave-active {
    transition-delay: 0.5s;
}


</style>
