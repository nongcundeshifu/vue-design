
// 优化响应式系统，实现可调度性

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
 * 在书中的实现，是在watchEffect中传入一个调度器函数，然后调用这个调度器函数来执行副作用函数，而这里是直接在trigger中调用调度器的add方法，并将副作用函数和选项传入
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
        /**
         * 如果正在执行的副作用函数中有和要触发的副作用函数是同一个的情况下，则不触发执行，避免无限递归调用
         * 这里只能处理自己副作用函数中的数据修改情况）且异步时无法处理，需要依赖异步队列的去重
         */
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
                return false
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

// --------------------使用--------------------------

const obj = {
    id: 1,
    name: 'zhou',
    age: 32,
}


const objProxy = createProxy(obj)

/**
 * 在副作用函数中修改响应式数据时，处理无限递归调用
 */
// function effect() {
//     console.log('objProxy id is', objProxy.id)
//     objProxy.id++
// }
//
// watchEffect(effect)

// --------------------分割--------------------------


/**
 * 两个副作用函数，互相修改对方依赖的数据
 */
function effect() {
    console.log('objProxy id is', objProxy.id)
    objProxy.age++
}

function effect2() {
    console.log('objProxy age is', objProxy.age)
    objProxy.id++
}

/**
 * 将副作用函数的更新，延迟到下一轮微任务执行
 */
watchEffect(effect, {
    flush: false,
})
watchEffect(effect2, {
    flush: false,
})

// setTimeout(() => {
//     objProxy.id++
//     objProxy.id++
//     objProxy.id++
// }, 3000)

Reflect.set(window, 'objProxy', objProxy)

