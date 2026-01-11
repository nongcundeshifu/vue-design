
// 优化响应式系统，书籍中的实现

type EffectFn = (...data: any[]) => any
type FlushType = 'pre' | 'post' | 'sync'
/**
 * 存储响应式对象和副作用函数之间的关联关系
 * bucket结构，其中target是原始对象（感觉也可以是代理对象）key是属性名，value是副作用函数集合（Set）
 * WeakMap {
 *   target1: Map {
 *     key1: Set [ effectFn1, effectFn2 ]
 *     key2: Set [ effectFn1, effectFn2 ]
 *   }
 *   target2: Map {
 *     key1: Set [ effectFn1, effectFn2 ]
 *     key2: Set [ effectFn1, effectFn2 ]
 *   }
 * }
 */
const bucket = new WeakMap<Record<string | symbol, any>, Map<string | symbol, Set<EffectFn>>>()

Reflect.set(window, 'bucket', bucket)


// 保存当前正在执行的副作用函数本身，方便让响应式对象和副作用函数进行关联。使用栈来处理嵌套的副作用函数
let activeEffectStack: EffectFn[] = []

// 代码抽离：追踪和关联响应式对象的副作用函数，依赖收集
function track<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    // 提前返回，如果不需要响应式依赖收集
    if (!activeEffectStack.length) {
        return
    }

    const activeEffect = activeEffectStack[activeEffectStack.length - 1]!

    let map = bucket.get(target)
    if (!map) {
        map = new Map()
        bucket.set(target, map)
    }

    let set = map.get(key)
    if (!set) {
        set = new Set()
        map.set(key, set)
    }

    // 本身会去重，所以不用担心同一个副作用函数被多次添加
    set.add(activeEffect)
    Reflect.get(activeEffect, 'deps')?.add(set)

}

// 触发响应式对象的副作用函数执行
function trigger<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    const set = bucket.get(target)?.get(key)

    if (!set) {
        return
    }

    const effectToRun = new Set<EffectFn>()
    set.forEach(fn => {
        /**
         * 如果正在执行的副作用函数中有和要触发的副作用函数是同一个的情况下，则不触发执行，避免无限递归调用
         * 这里只能处理自己副作用函数中的数据修改情况）且异步时无法处理，需要依赖异步队列的去重
         */
        if (!activeEffectStack.includes(fn)) {
            effectToRun.add(fn)
        }
    })
    effectToRun.forEach((fn) => {
        const scheduler = Reflect.get(fn, 'options').scheduler
        if (scheduler) {
            scheduler(fn)
        }
        else {
            fn()
        }
    })
}

/**
 * 清除副作用函数中，所有关联的响应式数据对其的依赖
 */
function cleanup(fn: EffectFn) {

    // 清除副作用函数关联的响应式数据
    const deps: Set<Set<EffectFn>> = Reflect.get(fn, 'deps')
    deps.forEach(set => {
        set.delete(fn)
    })
    deps.clear()

}

/**
 * 创建响应式代理对象
 */
function createProxy<T extends Record<string | symbol, any>>(obj: T) {
    return new Proxy<T>(obj, {
        get(target, key) {
            track(target, key);
            return Reflect.get(target, key)
        },
        set(target, key, value) {
            // 值一致时，不触发更新，严谨一点也可以考虑Object.is之类的
            if (Reflect.get(target, key) === value) {
                return true
            }
            // 用来处理麻烦的ts类型编写
            Reflect.set(target, key, value)
            trigger(target, key);
            return true
        }
    })
}

/**
 * 副作用函数执行的任务队列
 * 在执行副作用函数的过程中时，如果中间新增了副作用函数，那么执行是否要等到下一轮微任务再执行，则需要看实现需求。
 * 实现思路：基于一个任务队列，当需要执行时，将副作用函数添加到任务队列中，然后通过微任务的方式执行队列中的副作用函数
 */
const queueTask = {
    queue: new Set<EffectFn>(),

    isFlushing: false,

    add(effectFn: EffectFn) {
        this.queue.add(effectFn)
        if (this.isFlushing) {
            return
        }
        this.isFlushing = true
        Promise.resolve().then(() => {
            this.flush()
        }).finally(() => {
            this.isFlushing = false
        })
    },
    flush() {
        this.queue.forEach(effectFn => effectFn())
        this.queue.clear()
    },

}

Reflect.set(window, 'queueTask', queueTask)

/**
 * 侦听器，自动收集fn中的响应式数据依赖，当响应式数据变化时，重新执行fn
 */
function effect(fn: (...data: any[]) => any, options?: {
    flush?: FlushType,
    lazy?: boolean,
    scheduler?: (effectFn: EffectFn) => void,
}) {

    options = options || {}

    let onCleanupCallback: (() => void) | null = null
    function onCleanup(cleanFn: () => void) {
        onCleanupCallback = cleanFn
    }

    /**
     * 创建副作用函数，准备进行响应式依赖收集工作
     */
    function effectFn() {
        // 赋值currentEffect，保证副作用函数执行时，可以进行响应式依赖收集（解决分支代码切换时响应式依赖收集问题）
        cleanup(effectFn)
        activeEffectStack.push(effectFn)
        onCleanupCallback?.()
        const value = fn(onCleanup)
        activeEffectStack.pop()
        return value
    }

    /**
     * 当前有在执行的副作用函数时，说明是嵌套的副作用函数
     * 则将当前的副作用函数，设置为上一个副作用函数的next属性，以便在执行更新时，通过栈的上一个副作用函数获取到之前的副作用函数引用，防止创建一个新的，导致无法清理deps依赖
     */
    if (activeEffectStack.length > 0) {
        const oldEffectFn: EffectFn = Reflect.get(activeEffectStack[activeEffectStack.length - 1]!, 'next')
        if (oldEffectFn) {
            if (options?.lazy) {
                return oldEffectFn
            }
            oldEffectFn()
            return oldEffectFn
        }
        else {
            Reflect.set(activeEffectStack[activeEffectStack.length - 1]!, 'next', effectFn)
        }
    }

    Reflect.set(effectFn, 'deps', new Set())
    Reflect.set(effectFn, 'next', undefined)
    Reflect.set(effectFn, 'options', options)

    if (options?.lazy) {
        // 由外部控制执行
        return effectFn
    }
    effectFn()
    return effectFn
}

function watchEffect(fn: (...data: any[]) => any, options?: {
    flush?: FlushType,
}) {
    options = options || {}

    /**
     * 同步执行的副作用函数调度器
     */
    function syncScheduler() {
        effectFn()
    }

    /**
     * 响应式系统重副作用函数的调度器函数，用来调度副作用函数的执行
     */
    function queueScheduler() {
        queueTask.add(syncScheduler)
    }

    if (options.flush === 'sync') {
        Reflect.set(options, 'scheduler', syncScheduler)
    }
    else {
        Reflect.set(options, 'scheduler', queueScheduler)
    }
    const effectFn = effect((onCleanup) => {
        fn(onCleanup)
    }, options)
}

/**
 * 计算属性
 * 能否支持嵌套计算属性？和watchEffect嵌套？
 */
function computed(getter: EffectFn) {
    const origin = {
        value: undefined,
    }
    let value: any
    let oldValue: any
    // 是否需要重新计算标识
    let dirty = true

    const effectFn = effect(() => {
        return getter(oldValue)
    }, {
        lazy: true,
        scheduler() {
            dirty = true
            trigger(origin, 'value');
        }
    })

    return new Proxy(origin, {

        get(target, key) {
            if (key === 'value') {
                // 访问value时，如果需要计算新的值，则执行副作用函数
                if (dirty) {
                    oldValue = value
                    value = effectFn?.()
                    dirty = false
                }
                track(target, key);
                return value
            }
            return undefined
        },
    })
}

/**
 * 递归读取对象，以便其进行响应式依赖收集
 */
function traverse(obj: any, seen = new Set()) {
    if (typeof obj !== 'object' || obj === null || seen.has(obj)) {
        return
    }
    seen.add(obj)
    for (const key in obj) {
        traverse(obj[key], seen)
    }
    return obj

}

/**
 * watch函数，观察一个响应式数据，当其变化时执行回调
 */
function watch(source: any, fn: EffectFn, options?: {
    flush?: FlushType,
    immediate?: boolean
    once?: boolean,
}) {

    let oldValue: any = undefined
    let newValue: any = undefined

    let getter = () => {
        return traverse(source)
    }

    if (typeof source === 'function') {
        getter = source as any
    }

    options = options || {}
    Reflect.set(options, 'lazy', true)

    /**
     * 这里需要单独的一个清理函数，因为effect函数中设置的副作用和需要执行的副作用函数不是同一个（一个是getter，一个是fn）
     */
    let onCleanupCallback: (() => void) | null = null
    function onCleanup(cleanFn: () => void) {
        onCleanupCallback = cleanFn
    }

    // 控制是否执行过，用来判断once选项
    let isRun = false

    /**
     * 同步执行的副作用函数调度器
     */
    function syncScheduler() {
        if (options?.once && isRun) {
            return
        }
        isRun = true
        newValue = effectFn?.()
        onCleanupCallback?.()
        fn(oldValue, newValue, onCleanup)
        oldValue = newValue
    }

    /**
     * 响应式系统重副作用函数的调度器函数，用来调度副作用函数的执行
     */
    function queueScheduler() {
        queueTask.add(effectFn)
    }

    if (options.flush === 'sync') {
        Reflect.set(options, 'scheduler', syncScheduler)
    }
    else {
        Reflect.set(options, 'scheduler', queueScheduler)
    }

    const effectFn = effect(getter, options)

    if (options.immediate) {
        syncScheduler()
    }
    else {
        oldValue = effectFn();
    }

}

// --------------------使用watchEffect--------------------------

// const obj = {
//     id: 1,
//     name: 'zhou',
//     age: 32,
// }
//
//
// const objProxy = createProxy(obj)
//
// function effectTest1() {
//     const name = objProxy.id === 1 ? objProxy.name : 'default name'
//     console.log('objProxy name is', name)
// }
//
// watchEffect(effectTest1)

// --------------------使用watchEffect嵌套--------------------------

// const obj = {
//     id: 1,
//     name: 'zhou',
//     age: 32,
// }
//
//
// const objProxy = createProxy(obj)
//
// function effectTest1() {
//     console.log('objProxy id is', objProxy.id)
//
//     watchEffect(() => {
//         console.log('objProxy name is', objProxy.name)
//
//         watchEffect(() => {
//             console.log('objProxy age is', objProxy.age)
//         })
//     })
//
// }
//
// watchEffect(effectTest1)

// --------------------使用watchEffect处理无限循环--------------------------

// const obj = {
//     id: 1,
//     name: 'zhou',
//     age: 32,
// }
//
//
// const objProxy = createProxy(obj)
//
// /**
//  * 在副作用函数中修改响应式数据时，处理无限递归调用
//  */
// function effectTest() {
//     console.log('objProxy id is', objProxy.id)
//     objProxy.id++
// }
//
// watchEffect(effectTest)

// /**
//  * 两个副作用函数，互相修改对方依赖的数据
//  */
// function effectTest() {
//     console.log('objProxy id is', objProxy.id)
//     objProxy.age++
// }
//
// function effectTest2() {
//     console.log('objProxy age is', objProxy.age)
//     objProxy.id++
// }
//
// watchEffect(effectTest, {
//     // flush: 'sync',
// })
// watchEffect(effectTest2, {
//     // flush: 'sync',
// })

// --------------------使用watchEffect处理异步更新--------------------------

// const obj = {
//     id: 1,
// }
//
//
// const objProxy = createProxy(obj)
//
//
// function effectTest() {
//     console.log('objProxy id is', objProxy.id)
// }
//
// watchEffect(effectTest)

// /**
//  * 同一时间多次修改时的触发
//  */
// setTimeout(() => {
//     objProxy.id++
//     objProxy.id++
//     objProxy.id++
// }, 3000)

// --------------------使用watch--------------------------

// const obj = {
//     id: 1000,
//     name: 'zhou',
//     time: 1000,
// }
//
// const objProxy = createProxy(obj)
//
// /**
//  * watch监听
//  */
// watch(() => objProxy.time, (oldValue, newValue) => {
//     console.log('watch obj.time变化了', objProxy.time)
//     console.log('watch obj.time变化了', `旧值${oldValue}，新值${newValue}`)
// }, {
//     immediate: true,
//     // once: true,
// })
//
//
// watch(() => objProxy.id, async (oldValue, newValue, onCleanup) => {
//     console.log('watch obj.id变化了，旧值', oldValue)
//     console.log('watch obj.id变化了，新值', newValue)
//
//     let expired = false
//     onCleanup(() => {
//         expired = true
//         console.log('清理操作，取消本次异步任务')
//     })
//
//     await new Promise(resolve => setTimeout(resolve, newValue))
//
//     if (expired) {
//         return
//     }
//     objProxy.time = newValue
// }, {
//     // once: true,
// })


// --------------------使用computed--------------------------

const obj = {
    id: 1,
    name: 'zhou',
    age: 32,
}

const objProxy = createProxy(obj)

const objName = computed((old) => {
    console.log('计算属性objName执行了, old value is ', old)
    return 'obj name is ' + objProxy.name + ', age is ' + objProxy.age
})

watchEffect(() => {
    console.log('objProxy id is', objProxy.id)
    console.log('objName: ', objName.value)
})

Reflect.set(window, 'objProxy', objProxy)

