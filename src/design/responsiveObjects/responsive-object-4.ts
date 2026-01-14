
// 响应式对象的代理实现：代理数组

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
// 是否应该追踪依赖
let shouldTrack = true


/**
 * 由于ownKeys的代理钩子没有key，所以需要一个特殊的key来进行区分，其代表迭代的依赖收集
 */
const ITERATE_KEY = Symbol('ITERATE_KEY')

// 代码抽离：追踪和关联响应式对象的副作用函数，依赖收集
function track<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    // 提前返回，如果不需要响应式依赖收集
    if (!activeEffectStack.length || !shouldTrack) {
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
function trigger<T extends Record<string | symbol, any>>(target: T, key: string | symbol, type: TriggerType, value?: any) {
    const set = bucket.get(target)?.get(key)
    const iterateKeySet = bucket.get(target)?.get(ITERATE_KEY)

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

    /**
     * 处理数组相关的length更新
     */
    if (Array.isArray(target)) {
        /**
         * 如果是数组时触发ADD类型，那么其length也有所变化，需要把length的依赖也触发更新
         * 如果key为length，那么默认就会触发
         */
        if (key === 'length') {
            const map = bucket.get(target)
            // 当数组长度变短时，需要触发那些索引大于等于新长度的元素的副作用函数更新
            map?.forEach((set, key) => {
                if (typeof key === 'symbol') {
                    return
                }
                if (key >= value!) {
                    set?.forEach(fn => {
                        if (!activeEffectStack.includes(fn)) {
                            effectToRun.add(fn)
                        }
                    })
                }

            })
        }
        else if (type === 'ADD') {
            // 触发length相关的副作用函数
            const effects = bucket.get(target)?.get('length')
            effects?.forEach(fn => {
                if (!activeEffectStack.includes(fn)) {
                    effectToRun.add(fn)
                }
            })
        }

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

const originArrayMethods = {
    includes: Array.prototype.includes,
    push: Array.prototype.push,
}

/**
 * 重写的数组方案
 */
const arrayInstrumentations = {
    /**
     * 重写includes方法，让其同时在代理对象和原始对象上进行查找
     * indexOf 和 lastIndexOf也是类似
     */
    includes(searchElement: any, fromIndex?: number) {
        let value = originArrayMethods.includes.call(this, searchElement, fromIndex)
        if (value) {
            return value
        }
        return originArrayMethods.includes.call(Reflect.get(this, RAW_KEY), searchElement, fromIndex)
    },
    /**
     * 重写push方法，避免在push方法内部读取length属性时，进行响应式依赖收集，仅作为触发更新使用
     * 因为push语义上是修改数组
     */
    push(...args: any[]) {

        // 在push方法执行期间，关闭响应式依赖收集，避免将其读取值时作为依赖收集，其内部会修改数组值，从而触发其他依赖更新
        shouldTrack = false
        const res = originArrayMethods.push.apply(this, args)
        shouldTrack = true
        return res

        // 另外一种实现：也可以将push的实现修改为拆分为了新值的设置，这样可以避免了原始push中的值获取
        // let index = Reflect.get(this, RAW_KEY).length
        // args.forEach((arg) => {
        //     Reflect.set(this, index++, arg)
        // })
    },
}

/**
 * 创建响应式代理对象
 * isShallow：是否是浅响应式对象，仅第一层属性是响应式的
 */
function createReactive<T extends Object>(obj: T, options?: {
    shallow?: boolean,
    readOnly?: boolean,
}): T {

    const { shallow = false, readOnly = false } = options || {}

    /**
     * 如果已经是响应式对象，则直接返回，防止嵌套代理
     */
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

            /**
             * 处理自定义的数组原生方法
             */
            if (Array.isArray(target)) {
                if (arrayInstrumentations.hasOwnProperty(key)) {
                    return Reflect.get(arrayInstrumentations, key)
                }
            }

            /**
             * 非只读时，进行依赖收集
             * 需要处理内部的方法或者symbol等
             */
            if (!readOnly && typeof key !== 'symbol') {
                track(target, key);
            }

            let value = Reflect.get(target, key, receiver)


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
                /**
                 * 处理数组的响应式依赖收集，使用length，非数组使用ITERATE_KEY
                 */
                track(target, Array.isArray(target) ? 'length' : ITERATE_KEY);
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
            /**
             * 处理数组的类型，如果是length修改，那么其type也是ADD
             */
            const type: TriggerType = Array.isArray(target) ? (Number(key) < target.length ? 'SET' : 'ADD') : (hasKey ? 'SET' : 'ADD')
            Reflect.set(target, key, value, receiver)

            /**
             * 处理NaN，值不全等且不同时为NaN时，触发更新
             * 判断当前触发更新的对象，是否是当前代理对象对应的原始对象，这样可以避免在原型链上触发多余的更新
             */
            if (oldValue !== value && (value === value || oldValue === oldValue)
                && target === Reflect.get(receiver, RAW_KEY)) {
                trigger(target, key, type, value);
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
    /**
     * 这里可以保护异步死循环，在执行时添加同样的副作用任务不会生效
     */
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


// --------------------数组响应式的依赖收集（length相关）--------------------------

const obj: any = [1, 1, 1]

const objProxy = reactive(obj)


// /**
//  * 数组响应式：普通for循环访问
//  */
// watchEffect(() => {
//
//     console.log('普通for循环访问（求和）')
//     let sum = 0
//     for (let i = 1; i < objProxy.length; i++) {
//         sum += objProxy[i]
//     }
//     console.log('数组元素和(除了第一个元素）：', sum)
// })

// /**
//  * 数组响应式：普通for循环访问，他没有通过length来作为依赖收集，而是直接通过具体的数字进行依赖收集，此时length变化时（变少时），也应该要触发相应的副作用函数更新
//  */
// watchEffect(() => {
//
//     console.log('普通for循环访问，小于原本的数组长度，指定前3个数字求和')
//     let sum = 0
//     for (let i = 0; i < 3; i++) {
//         sum += objProxy[i]
//     }
//     console.log('数组前3个元素和：', sum)
// })
//
// /**
//  * 数组响应式：普通for循环访问，他没有通过length来作为依赖收集，而是直接通过具体的数字进行依赖收集，此时length变化时（变少时），也应该要触发相应的副作用函数更新
//  */
// watchEffect(() => {
//
//     console.log('普通for循环访问，大于原版的数组长度，指定前5个数字求和')
//     let sum = 0
//     for (let i = 0; i < 5; i++) {
//         sum += objProxy[i]
//     }
//     console.log('数组前5个元素和：', sum)
// })

// setTimeout(() => {
//     console.log('修改objProxy数组长度为2')
//     objProxy.length = 2
// }, 5000)

// --------------------数组响应式的依赖收集for遍历--------------------------

// const obj: any = [1, 1, 1]
//
// const objProxy = reactive(obj)



// /**
//  * for in循环遍历，通常应该避免使用for in遍历数组
//  */
// watchEffect(() => {
//     console.log('for...in遍历数组：')
//     for (const key in objProxy) {
//         console.log('for in key is', key, typeof key)
//     }
// })

// /**
//  * for of迭代遍历
//  */
// watchEffect(() => {
//     console.log('for...of迭代数组：')
//     for (const value of objProxy) {
//         console.log('for of value is', value)
//     }
// })

// --------------------数组响应式的数组方法--------------------------

// const obj: any = [1, 1, 1]
//
// const objProxy = reactive(obj)
//
// /**
//  * 数组原型方法：forEach
//  */
// watchEffect(() => {
//     console.log('数组原型方法的迭代forEach')
//     objProxy.forEach(() => {
//         console.log('数组forEach方法迭代')
//     })
// })

// --------------------数组响应式的数组方法：元素查找--------------------------

// const obj: any = { id: 1}
//
// const objProxy = reactive([obj])
//
// /**
//  * 数组原型方法：includes
//  */
// watchEffect(() => {
//     console.log('数组原型方法的includes')
//     console.log('判断代理对象的includes结果', objProxy.includes(objProxy[0]))
//     console.log('判断原始对象的includes结果', objProxy.includes(obj))
// })

// --------------------数组响应式的数组方法：隐式的length修改（push、shift等方法）--------------------------

// const obj = [1, 2, 3]
//
// const objProxy = reactive(obj)
//
// /**
//  * 数组原型方法：push
//  * 多个watchEffect调用push时的循环
//  */
// watchEffect(() => {
//     console.log('watchEffect1: 隐式的length修改（push、shift等方法）')
//     console.log('watchEffect1: length的值读取', objProxy.length)
//     objProxy.push(4)
// })
// watchEffect(() => {
//     console.log('watchEffect2: 隐式的length修改（push、shift等方法）')
//     console.log('watchEffect2: length的值读取', objProxy.length)
//     objProxy.push(5)
// })
// watchEffect(() => {
//     console.log('watchEffect3: length更新', objProxy.length)
// })


// --------------------数组响应式的数组方法：一般方法--------------------------

/**
 * 数组原型方法：join
 */
watchEffect(() => {
    console.log('数组原型方法的迭代join')
    console.log(objProxy.join('-'))
})

/**
 * 数组原型方法：concat
 */
watchEffect(() => {
    console.log('数组原型方法的迭代concat')
    console.log(objProxy.concat([100, 200]))
})


// ----------------------------------------------

Reflect.set(window, 'objProxy', objProxy)


