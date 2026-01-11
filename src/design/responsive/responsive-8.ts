
// 优化响应式系统，实现watch更新的过期清理

type EffectFn = (...data: any[]) => any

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

// 临时保存当前正在执行的副作用函数本身，方便让响应式对象和副作用函数进行关联。使用栈来处理嵌套的副作用函数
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

/**
 * 响应式系统重副作用函数的调度器，用来调度副作用函数的执行
 * 在执行副作用函数的过程中时，如果中间新增了副作用函数，那么执行是否要等到下一轮微任务再执行，则需要看实现需求。
 * 实现思路：基于一个任务队列，当需要执行时，将副作用函数添加到任务队列中，然后通过微任务的方式执行队列中的副作用函数
 */
const scheduler = {
    queue: new Set<EffectFn>(),

    isFlushing: false,

    add(effectFn: EffectFn, options?: {
        flush?: boolean,
    }) {
        const { flush } = options || {}
        if (flush) {
            effectFn()
            return
        }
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

Reflect.set(window, 'scheduler', scheduler)

// 触发响应式对象的副作用函数执行
function trigger<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    const set = bucket.get(target)?.get(key)

    if (!set) {
        return
    }

    const effectToRun = new Set<EffectFn>()
    set.forEach(fn => {
        // 如果正在执行的副作用函数中有和要触发的副作用函数是同一个的情况下，则不触发执行，避免无限递归调用
        if (!activeEffectStack.includes(fn)) {
            effectToRun.add(fn)
        }
    })
    effectToRun.forEach((fn) => {
        scheduler.add(fn, Reflect.get(fn, 'options'))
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

// 通过currentEffect变量，来告诉响应式数据，当前执行的副作用函数是谁
function watchEffect(fn: (...data: any[]) => any, options?: {
    flush?: boolean,
}) {

    /**
     * 创建副作用函数，准备进行响应式依赖收集工作
     */
    function effectFn() {
        // 赋值currentEffect，保证副作用函数执行时，可以进行响应式依赖收集（解决分支代码切换时响应式依赖收集问题）
        cleanup(effectFn)
        activeEffectStack.push(effectFn)
        fn()
        activeEffectStack.pop()
    }

    /**
     * 当前有在执行的副作用函数时，说明是嵌套的副作用函数
     * 则将当前的副作用函数，设置为上一个副作用函数的next属性，以便在执行更新时，通过栈的上一个副作用函数获取到之前的副作用函数引用，防止创建一个新的，导致无法清理deps依赖
     */
    if (activeEffectStack.length > 0) {
        const oldEffectFn: EffectFn = Reflect.get(activeEffectStack[activeEffectStack.length - 1]!, 'next')
        if (oldEffectFn) {
            oldEffectFn()
            return
        }
        else {
            Reflect.set(activeEffectStack[activeEffectStack.length - 1]!, 'next', effectFn)
        }
    }

    Reflect.set(effectFn, 'deps', new Set())
    Reflect.set(effectFn, 'next', undefined)
    Reflect.set(effectFn, 'options', options || {})
    effectFn()

}

/**
 * 能否支持嵌套计算属性？和watchEffect嵌套？
 */
function computed(getter: EffectFn) {
    const origin = {
        value: undefined,
    }
    let value: any
    // 是否需要重新计算标识
    let dirty = true
    const proxy = new Proxy(origin, {

        get(target, key) {
            if (key === 'value') {
                // 访问value时，如果需要计算新的值，则执行副作用函数
                if (dirty) {
                    effectFn(true)
                    dirty = false
                }
                track(target, key);
                return value
            }
            return undefined
        },
    })

    /**
     * 创建副作用函数，准备进行响应式依赖收集工作，且这里包含了原本函数的执行
     * 这里的行为和watchEffect类似，不过多了一个compute参数，表示是否是计算新的值
     * 这样就可以让计算属性在访问value时，才进行值的计算，而在依赖的响应式数据变化时，仅仅是把dirty设置为true，并触发该计算属性的副作用依赖执行，反正在后续访问该计算属性时会重新计算。
     */
    function effectFn(compute?: boolean) {
        if (!compute) {
            dirty = true
            trigger(origin, 'value');
            return
        }
        // 赋值currentEffect，保证副作用函数执行时，可以进行响应式依赖收集（解决分支代码切换时响应式依赖收集问题）
        cleanup(effectFn)
        activeEffectStack.push(effectFn)
        value = getter()
        activeEffectStack.pop()
    }

    Reflect.set(effectFn, 'deps', new Set())

    return proxy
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
    immediate?: boolean
    once?: boolean,
}) {

    let value: any = undefined
    let onCleanupCallback: (() => void) | null = null

    let getter = () => {
        return traverse(source)
    }

    if (typeof source === 'function') {
        getter = source as any
    }

    let isRun = false

    function onCleanup(cleanFn: () => void) {
        onCleanupCallback = cleanFn
    }

    function run(oldValue: any, newValue: any) {
        if (options?.once && isRun) {
            return
        }
        isRun = true
        onCleanupCallback?.()
        fn(oldValue, newValue, onCleanup)
    }



    /**
     * 创建副作用函数，准备进行响应式依赖收集工作，且这里包含了原本函数的执行
     * 依赖更新时，会直接触发该函数的执行，而此时需要执行的时外层的run函数，而不是getter函数，所以用了collect来判断是否是收集阶段的执行
     * 感觉耦合在一起了，不如在触发副作用函数更新时，触发一个调度器函数，然后再调度器函数中自行确定要执行effectFn还是其他逻辑
     * 也就是要改成响应式更新时，通过参数区分触发的是一个调度函数还是直接触发effectFn执行
     * scheduler 调度函数就相当于一个回调函数
     */
    function effectFn(lazyRun?: boolean) {
        // 赋值currentEffect，保证副作用函数执行时，可以进行响应式依赖收集（解决分支代码切换时响应式依赖收集问题）
        cleanup(effectFn)
        activeEffectStack.push(effectFn)
        const newValue = getter();
        activeEffectStack.pop()

        /**
         * MARK：这里是否应该考虑在依赖收集之外执行？不然，如果出现嵌套，此时执行run，可能会导致里面使用的响应式数据，收集到了外层的副作用函数中
         */
        if (!lazyRun) {
            run(value, newValue);
        }
        value = newValue
    }

    Reflect.set(effectFn, 'deps', new Set())

    effectFn(!options?.immediate)

}

// --------------------使用--------------------------

const obj = {
    id: 1000,
    name: 'zhou',
    time: 1000,
}


const objProxy = createProxy(obj)

/**
 * watch监听
 */
watch(() => objProxy.time, () => {
    console.log('watch obj.time变化了', objProxy.time)
}, {
    immediate: true,
})



watch(() => objProxy.id, async (oldValue, newValue, onCleanup) => {
    console.log('watch obj.id变化了，旧值', oldValue)
    console.log('watch obj.id变化了，新值', newValue)

    let expired = false
    onCleanup(() => {
        expired = true
        console.log('清理操作，取消本次异步任务')
    })

    await new Promise(resolve => setTimeout(resolve, newValue))

    if (expired) {
        return
    }
    objProxy.time = newValue
}, {
    // once: true,
})

Reflect.set(window, 'objProxy', objProxy)

