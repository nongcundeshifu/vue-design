
// 初级响应式系统

type EffectFn = (...data: any[]) => any

const bucket = new Set<EffectFn>()

Reflect.set(window, 'bucket', bucket)

const obj = {
    id: 1,
}

// 临时保存当前正在执行的副作用函数本身，方便让响应式对象和副作用函数进行关联
let currentEffect: EffectFn | null = null

const objProxy = new Proxy(obj, {
    get(target, key) {
        if (currentEffect && !bucket.has(currentEffect)) {
            bucket.add(currentEffect)
        }
        return target[key as keyof typeof target];
    },
    set(target, key, value) {
        target[key as keyof typeof target] = value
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

function effect() {
    const id = objProxy.id
    const idStr = 'effect idStr is: ' + objProxy.id
    console.log('effect id', id)
    console.log(idStr)
}

function effect2() {
    const id = objProxy.id
    const idStr = 'effect2 idStr is: ' + objProxy.id
    console.log('effect2 id', id)
    console.log(idStr)
}

watchEffect(effect)
watchEffect(effect2)


Reflect.set(window, 'objProxy', objProxy)

