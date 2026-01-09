
// 确认一些边界条件

type EffectFn = (...data: any[]) => any

const bucket = new Set<EffectFn>()

Reflect.set(window, 'bucket', bucket)

const obj = {
    id: 2,
    name: 'Responsive',
}

// 临时保存当前正在执行的副作用函数本身，方便让响应式对象和副作用函数进行关联
let currentEffect: EffectFn | null = null

const objProxy = new Proxy(obj, {
    get(target, key) {
        console.log('proxy get key', key)
        if (currentEffect && !bucket.has(currentEffect)) {
            bucket.add(currentEffect)
        }
        return target[key as keyof typeof target];
    },
    set(target, key, value) {
        Reflect.set(target, key, value)
        bucket.forEach(fn => fn())
        return true
    }
})

// 通过currentEffect变量，来告诉响应式数据，当前执行的副作用函数是谁
function watchEffect(fn: (...data: any[]) => any) {
    currentEffect = fn
    fn()
    currentEffect = null
}

/**
 * 确认短路操作时，是否会产生依赖收集
 * 结论：当使用短路操作符时，如果左侧表达式决定了结果，右侧表达式不会被执行，因此不会触发依赖收集。
 */
function effect() {
    const name = objProxy.id === 1 ? objProxy.name : ''
    console.log('objProxy name is', name);
}

watchEffect(effect)


Reflect.set(window, 'objProxy', objProxy)

