
// 响应式对象的代理实现：支持readonly和shallowReadonly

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


/**
 * 由于ownKeys的代理钩子没有key，所以需要一个特殊的key来进行区分，其代表迭代的依赖收集
 */
const ITERATE_KEY = Symbol('ITERATE_KEY')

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

type TriggerType = 'SET' | 'ADD' | 'DELETE'

// 触发响应式对象的副作用函数执行
function trigger<T extends Record<string | symbol, any>>(target: T, key: string | symbol, type: TriggerType) {
    const set = bucket.get(target)?.get(key)
    const iterateKeySet = bucket.get(target)?.get(ITERATE_KEY)
    if (!set && !iterateKeySet) {
        return
    }

    const effectToRun = new Set<EffectFn>()
    set?.forEach(fn => {
        /**
         * 如果正在执行的副作用函数中有和要触发的副作用函数是同一个的情况下，则不触发执行，避免无限递归调用
         * 这里只能处理自己副作用函数中的数据修改情况）且异步时无法处理，需要依赖异步队列的去重
         */
        if (!activeEffectStack.includes(fn)) {
            effectToRun.add(fn)
        }
    })

    /**
     * 处理新增和删除属性时，触发迭代相关的副作用函数
     */
    if (type === 'ADD' || type === 'DELETE') {
        iterateKeySet?.forEach(fn => {
            if (!activeEffectStack.includes(fn)) {
                effectToRun.add(fn)
            }
        })
    }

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


const Reactive_Flag = Symbol('__v_isReactive')
/**
 * 判断是否是响应式对象
 */
function isReactive(obj: any): boolean {

    if (obj === null || obj === undefined) {
        return false
    }
    return !!Reflect.get(obj, Reactive_Flag)

}


/**
 * 定义一个symbol，用来获取代理对象的原始对象
 */
const RAW_KEY = Symbol('RAW_KEY')

/**
 * 缓存已经创建的响应式代理对象，避免重复创建
 * key：原始对象，value：代理对象
 */
const reactiveMap = new WeakMap<Object, Object>()

/**
 * 创建响应式代理对象
 * isShallow：是否是浅响应式对象，仅第一层属性是响应式的
 */
function createReactive<T extends Object>(obj: T, options?: {
    shallow?: boolean,
    readOnly?: boolean,
}): T {

    const { shallow = false, readOnly = false } = options || {}

    if (isReactive(obj)) {
        return obj
    }

    if (reactiveMap.has(obj)) {
        return reactiveMap.get(obj) as T
    }

    const proxy = new Proxy<T>(obj, {
        /**
         * 处理属性访问的响应式依赖收集
         */
        get(target, key, receiver) {
            if (key === RAW_KEY) {
                return target
            }
            if (key === Reactive_Flag) {
                return true
            }
            if (!readOnly) {
                track(target, key);
            }

            const value = Reflect.get(target, key, receiver)

            if (shallow) {
                return value
            }

            if (typeof value === 'object' && value !== null) {
                // 深层次响应式处理
                return createReactive(value, {
                    readOnly,
                })
            }

            return value
        },
        /**
         * 处理in操作符的响应式依赖收集
         */
        has(target, key) {
            if (!readOnly) {
                track(target, key);
            }
            return Reflect.has(target, key)
        },
        /**
         * 处理for...in等迭代操作的响应式依赖收集，这个属于ECMA规范的定义
         * 等同于将获取响应式对象所有属性视为一个操作，为其进行依赖收集，而不会将其分散到其他每个属性上，只收集一次。
         */
        ownKeys(target) {
            if (!readOnly) {
                track(target, ITERATE_KEY);
            }
            return Reflect.ownKeys(target)
        },
        deleteProperty(target, key) {
            if (readOnly) {
                console.warn('该响应式对象是只读的，无法进行属性删除操作')
                return true
            }
            if (!Object.prototype.hasOwnProperty.call(target, key)) {
                return true
            }
            const res = Reflect.deleteProperty(target, key)
            /**
             * 当删除属性成功时，触发响应式依赖更新
             */
            if (res) {
                trigger(target, key, 'DELETE');
            }
            return true
        },
        /**
         * 处理属性设置的响应式依赖触发
         */
        set(target, key, value, receiver) {
            if (readOnly) {
                console.warn('该响应式对象是只读的，无法进行属性设置操作')
                return true
            }
            // 获取旧值，值一致时，不触发更新，严谨一点也可以考虑Object.is之类的，注意，这里不要添加receiver，不然就会出现设置时读取，可能产生了额外的依赖收集
            const oldValue = Reflect.get(target, key)

            const hasKey = Object.prototype.hasOwnProperty.call(target, key)
            const type: TriggerType = hasKey ? 'SET' : 'ADD'
            Reflect.set(target, key, value, receiver)
            /**
             * 处理NaN，值不全等且不同时为NaN时，触发更新
             * 判断当前触发更新的对象，是否是当前代理对象对应的原始对象，这样可以避免在原型链上触发多余的更新
             */
            if (oldValue !== value && (value === value || oldValue === oldValue)
                && target === Reflect.get(receiver, RAW_KEY)) {
                trigger(target, key, type);
            }

            return true
        },
    })
    reactiveMap.set(obj, proxy)
    return proxy
}

/**
 * 创建深响应式对象
 */
function reactive<T extends Object>(obj: T): T {
    return createReactive(obj)
}

/**
 * 创建浅响应式对象
 */
function shallowReactive<T extends Object>(obj: T): T {
    return createReactive(obj, {
        shallow: true,
    })
}

/**
 * 深响应式对象
 * 深层只读响应式对象
 */
function readonly<T extends Object>(obj: T): T {
    return createReactive(obj, {
        readOnly: true,
    })
}

/**
 * 浅响应式对象
 * 浅只读响应式对象
 * 注意：没有浅响应式对象，深只读，因为浅响应式对象时，直接返回嵌套的原始对象数据了
 */
function shallowReadonly<T extends Object>(obj: T): T {
    return createReactive(obj, {
        shallow: true,
        readOnly: true,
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
export function computed(getter: EffectFn) {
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
            // TODO：这里真的是set类型吗？
            trigger(origin, 'value', 'SET');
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
export function watch(source: any, fn: EffectFn, options?: {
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


// --------------------只读响应式--------------------------

// const obj: any = {
//     id: 1,
//     user: {
//         name: 'zhou',
//         age: 18,
//     }
// }
// const objProxy = readonly(obj)
//
//
// /**
//  * 深层次的只读响应依赖
//  */
// watchEffect(() => {
//     console.log('objProxy.user.name', objProxy.user.name)
// })
//
// setTimeout(() => {
//     // 打印警告，只读的
//     console.log('更新objProxy.id')
//     objProxy.id = 10
// }, 5000)

// --------------------只读响应式--------------------------

const obj: any = {
    id: 1,
    user: {
        name: 'zhou',
        age: 18,
    }
}
const objProxy = shallowReadonly(obj)


/**
 * 浅只读的响应依赖
 */
watchEffect(() => {
    console.log('objProxy.user.name', objProxy.user.name)
})

setTimeout(() => {
    // 打印警告，只读的
    console.log('更新objProxy.id，会失败')
    objProxy.id = 10
    console.log('更新objProxy.user.name，可以成功')
    objProxy.user.name = 'li'
}, 5000)



// ----------------------------------------------

Reflect.set(window, 'objProxy', objProxy)


