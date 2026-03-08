
// 响应式对象的代理实现：ref的实现

export type EffectFn = (...data: any[]) => any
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
 * 这里的依赖清除，还需要更加严谨，尤其是target为map时，key可以是任意值，一般情况下的weakMap可以清除，不过全局对象时貌似不一定，需要手动清理（通过停止watchEffect）
 *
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
/**
 * 当map使用keys方法时，触发的的副作用函数依赖收集key
 */
const MAP_KEY_ITERATE_KEY = Symbol('MAP_KEY_ITERATE_KEY')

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
     * 处理Map的forEach方法，这种情况下，即使是set类型，也应该触发迭代的副作用函数（当后续ref实现后，可能让ref类型来触发依赖收集比较合适）目前是一把梭，即使副作用函数没有使用value也会更新
     */
    if (type === 'ADD' || type === 'DELETE' || (target instanceof Map && type === 'SET')) {
        iterateKeySet?.forEach(fn => {
            if (!activeEffectStack.includes(fn)) {
                effectToRun.add(fn)
            }
        })
    }
    if (type === 'ADD' || type === 'DELETE' && (target instanceof Map)) {
        const iterateMapKeySet = bucket.get(target)?.get(MAP_KEY_ITERATE_KEY)
        iterateMapKeySet?.forEach(fn => {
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
 * 注意，不要用一些访问属性的方式来判断，否则会触发响应式依赖收集
 */
function isReactive(obj: any): boolean {

    return !!(obj && obj[Reactive_Flag])
}

/**
 * 判断某个值是否可以被代理
 */
function canBeProxy(obj: any): obj is object {
    return typeof obj === 'object' && obj !== null
}




/**
 * 定义一个symbol，用来获取代理对象的原始对象
 */
const RAW_KEY = Symbol('RAW_KEY')

/**
 * 缓存已经创建的响应式代理对象，避免重复创建。书中用的是Map，这里用WeakMap是否合适？原始对象不存在了，那么其代理对象还有必要存在吗？
 * 我觉得是合理的，不使用map，则需要处理代理对象的回收，而原始对象和代理对象只要未被垃圾回收（代理对象本身有闭包引用了原始对象），那么就可以继续使用代理对象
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
function createReactive<T extends object>(obj: T, options?: {
    shallow?: boolean,
    readOnly?: boolean,
}): T {

    if (obj instanceof Set || obj instanceof Map) {
        return createReactiveSet(obj)
    }

    const { shallow = false, readOnly = false } = options || {}

    /**
     * 如果已经是响应式对象，则直接返回，防止嵌套代理
     * TODO：其实可以嵌套，只不过这里的实现比较粗糙。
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
            if (key === REF_FLAG) {
                return Reflect.get(target, key, receiver)
            }

            const isArray = Array.isArray(target)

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
             */
            if (!readOnly) {
                track(target, key);
            }

            let value = Reflect.get(target, key, receiver)


            /**
             * 浅响应式对象，也不会解包
             */
            if (shallow) {
                return value
            }

            /**
             * 数组不要解包，避免响应式依赖收集不一致
             */
            const unPackValue = isArray ? value : unPackRef(value)

            if (canBeProxy(unPackValue)) {
                // 深层次响应式处理
                return createReactive(unPackValue, {
                    readOnly,
                })
            }

            return unPackValue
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

            /**
             * 处理ref对象的解包：如果不是一个数组，且旧值是ref且新值不是ref，则设置旧值的value属性
             */
            if (!Array.isArray(target) && isRef(oldValue) && !isRef(value)) {
                Reflect.set(oldValue, 'value', value)
            }
            else {
                Reflect.set(target, key, value, receiver)
            }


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
 * 处理Map和set的迭代器entries方法
 */
const mutableInstrumentationsIterator = function (this: any) {
    const target = this[RAW_KEY]

    const iterator = target[Symbol.iterator]()

    track(target, ITERATE_KEY);

    return {
        next(...args: any[]) {

            const { value, done } = iterator.next(...args)
            const isSet = target instanceof Set
            /**
             * set和map的迭代器对象返回不一样
             */
            const returnValue = value ?
                (isSet ?
                    canBeProxy(value[0]) ? createReactive(value[0]) : value[0]
                        : [canBeProxy(value[0]) ? createReactive(value[0]) : value[0], canBeProxy(value[1]) ? createReactive(value[1])
                            : value[1]])
                : value

            return {
                value: returnValue,
                done,
            }
        },
        [Symbol.iterator]() {
            return this
        },
    }
}

/**
 * 定义需要自定义Set方法的对象
 * ['add', 'clear', 'delete', 'forEach', 'has', 'values', 'entries', 'keys', Symbol.iterator]
 */
const mutableInstrumentations: any = {

    // ------------set专属-----------
    add(value: any) {
        const target = this[RAW_KEY]
        const has = target.has(value)
        const res = target.add(value)
        if (!has) {
            // 这里的value其实可以被忽略，重点是用ADD触发ITERATE_KEY
            trigger(target, value, 'ADD')
        }
        return res
    },

    // ------------map专有-----------
    /**
     * set可以更新，也可以添加
     */
    set(key: any, value: any) {
        const target = this[RAW_KEY]
        const has = target.has(key)
        const oldValue = target.get(key)
        /**
         * 处理值设置时，原始数据污染问题。
         */
        target.set(key, isReactive(value) ? value[RAW_KEY] : value)
        if (!has) {
            trigger(target, key, 'ADD')
        }
        else if(oldValue !== value && (value === value || oldValue === oldValue)) {
            trigger(target, key, 'SET')
        }
        return target
    },
    /**
     * 这里只针对key进行依赖收集
     */
    get(key: any) {
        const target = this[RAW_KEY]
        /**
         * 这里使用key，因为他和对象类型，可以基于key来做依赖收集
         */
        track(target, key);
        const value = target.get(key)
        /**
         * 如果要实现浅代理，则不需要这一步，不过需要透传参数进行判断，可能还需要包一层
         */
        if (canBeProxy(value)) {
            return createReactive(value)
        }
        return value
    },


    // ------------通用-----------
    delete(key: any) {
        const target = this[RAW_KEY]
        const res = target.delete(key)
        if (res) {
            trigger(target, key, 'ADD')
        }
        return res
    },
    clear() {
        const target = this[RAW_KEY]
        const size = target.size
        target.clear()
        if (size !== 0) {
            trigger(target, '', 'ADD')
        }
    },
    /**
     * 对于set和map来说，这里触发的是所有值的迭代依赖更新
     */
    has(key: any) {
        const target = this[RAW_KEY]
        track(target, ITERATE_KEY);
        return target.has(key)
    },
    forEach(callback: (value: any, key: any, map: Set<any> | Map<any, any>) => void, thisArg?: any) {
        const target = this[RAW_KEY]
        /**
         * 这里将视为迭代的依赖，而不是某个具体的值，这在set中是合理的，但是map中则不行，因为map有key和value，如果map某个键的值变化了，理论上也需要更新
         */
        track(target, ITERATE_KEY);

        const isSet = target instanceof Set

        /**
         * 需要处理传递给callback的数据是一个响应式的对象
         */
        return target.forEach((value: any, key: any) => {
            const callbackValue = canBeProxy(value) ? createReactive(value) : value
            const callbackKey = canBeProxy(key) ? createReactive(key) : key
            return callback.call(thisArg, callbackValue, isSet ? callbackValue : callbackKey, this)
        })
    },
    // ------------下面是迭代器方法:entries\keys\values-----------
    [Symbol.iterator]: mutableInstrumentationsIterator,
    entries: mutableInstrumentationsIterator,
    /**
     * 这里需要特殊处理，当用户使用keys时，其默认行为是只关心key，和其他的迭代方法不一样，所以在触发trigger的SET类型时，不需要触发ITERATE_KEY
     * 所以这里用一个单独的key
     */
    keys() {
        const target = this[RAW_KEY]

        const iterator = target.keys()

        track(target, MAP_KEY_ITERATE_KEY);

        return {
            next(...args: any[]) {

                const { value, done } = iterator.next(...args)

                return {
                    value: value ? canBeProxy(value) ? createReactive(value) : value : value,
                    done,
                }
            },
            [Symbol.iterator]() {
                return this
            },
        }
    },
    values() {
        const target = this[RAW_KEY]

        const iterator = target.values()

        track(target, ITERATE_KEY);

        return {
            next(...args: any[]) {

                const { value, done } = iterator.next(...args)

                return {
                    value: value ? canBeProxy(value) ? createReactive(value) : value : value,
                    done,
                }
            },
            [Symbol.iterator]() {
                return this
            },
        }
    },

}

/**
 * 代理集合：set和map
 * 注意：这里先不考虑在set对象上添加自定义属性的响应式代理
 * 这里未处理只读的情况，后续可以考虑
 */
function createReactiveSet<T extends (Set<any> | Map<any, any>)>(set: T): T {

    /**
     * 如果已经是响应式对象，则直接返回，防止嵌套代理
     */
    if (isReactive(set)) {
        return set
    }

    if (reactiveMap.has(set)) {
        return reactiveMap.get(set) as T
    }

    const proxy = new Proxy<T>(set, {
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
            if (key === REF_FLAG) {
                return Reflect.get(target, key, receiver)
            }

            if (key === 'size') {
                /**
                 * 这里视为迭代的副作用依赖，方便在触发更新时服用之前的逻辑
                 */
                track(target, ITERATE_KEY);
                /**
                 * 由于Set的getter属性（例如size属性），其内部会做严格判断，故无法使用代理对象作为this来调用
                 */
                return Reflect.get(target, key, target)
            }
            return mutableInstrumentations[key]
        },
    })
    reactiveMap.set(set, proxy)
    return proxy
}

/**
 * 创建深响应式对象
 */
export function reactive<T extends Object>(obj: T): T {
    return createReactive(obj)
}

/**
 * 创建浅响应式对象
 */
export function shallowReactive<T extends Object>(obj: T): T {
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
 * TODO：如何实现对一个浅响应式对象的浅只读代理？例如组件的props对象，它可以被组件渲染更新时修改，但是对于组件内部逻辑来说不可修改。就需要对本身为浅响应式对象进行浅只读代理
 * 这里就需要实现一个嵌套代理
 * vue的响应式系统则可以对一个可变的响应式对象进行只读代理。因为它的实现，可以对其进行判断，并且是分层的
 */
export function shallowReadonly<T extends Object>(obj: T): T {
    return createReactive(obj, {
        shallow: true,
        readOnly: true,
    })
}

type Ref<T> = {
    value: T
}

/**
 * 判断是否是一个ref
 * 注意，不要触发访问这个响应式对象，不然会触发意外的依赖收集
 */
function isRef(value: any): value is Ref<any> {

    return !!(value && value[REF_FLAG])
}

/**
 * 解包一个ref
 */
function unPackRef(value: any): any {
    if (isRef(value)) {
        return value.value
    }
    return value
}

/**
 * 创建一个ref
 */
function createRef<T extends any>(value: T, options?: {
    shallow?: boolean,
}): Ref<T> {

    /**
     * 如果已经是ref了，则直接返回
     */
    if (isRef(value)) {
        return value
    }

    const wrapper = {
        value: value,
    }

    /**
     * 定义一个不可枚举且不可写的属性，标识这是一个ref对象
     */
    Object.defineProperty(wrapper, REF_FLAG, {
        value: true,
    })

    return createReactive(wrapper, {
        shallow: options?.shallow,
    })
}

const REF_FLAG = '__v_isRef'

/**
 * 使用ref创建原始值
 */
export function ref<T extends any>(value: T) {
    return createRef(value)
}

/**
 * 仅读的ref
 */
export function shallowRef<T extends any>(value: T) {
    return createRef(value, {
        shallow: true,
    })
}

/**
 * toRef:可以将值、refs 或 getters 规范化为 refs
 * 也可以基于响应式对象上的一个属性，创建一个对应的 ref。这样创建的 ref 与其源属性保持同步：改变源属性的值将更新 ref 的值，反之亦然。
 */
function toRef<T extends any>(obj: any, key: string): Ref<T> {
    const wrapper = {
        get value() {
            return obj[key]
        },
        /**
         * 可写，则实现双向更新
         */
        set value(value: T) {
            obj[key] = value
        },
    }
    Object.defineProperty(wrapper, REF_FLAG, {
        value: true,
    })
    return wrapper
}

/**
 * toRefs
 */
function toRefs<T>(obj: T): Record<keyof T, Ref<any>> {
    const ret: any = {}
    for (const key in obj) {
        ret[key] = toRef(obj, key)
    }

    Object.defineProperty(ret, REF_FLAG, {
        value: true,
    })
    return ret
}

/**
 * toRaw
 * 获取一个响应式对象的原始对象数据
 */
export function toRaw(data: any) {
    if (isRef(data)) {
        return data.value[RAW_KEY]
    }
    if (isReactive(data)) {
        return data[RAW_KEY]
    }
    return data
}

/**
 * 代理一个对象，在访问或者设置其属性时，自动解包ref
 */
export function proxyRefs<T extends object>(obj: T) {
    return new Proxy(obj, {
        get(target: T, p: string | symbol, receiver: any): any {
            const value = Reflect.get(target, p, receiver)

            if (isRef(value)) {
                return value.value
            }
            return value
        },
        set(target: T, p: string | symbol, newValue: any, receiver: any): boolean {
            const value = Reflect.get(target, p, receiver)
            if (isRef(value)) {
                value.value = newValue
                return true
            }
            return Reflect.set(target, p, newValue, receiver)
        }
    })
}


// -------------分割---------------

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
     * 标识该effect是否已经被停止
     */
    let stop = false

    /**
     * 创建副作用函数，准备进行响应式依赖收集工作
     */
    function effectFn() {
        if (stop) {
            console.warn('该副作用函数已经被停止执行')
            return
        }
        // 赋值currentEffect，保证副作用函数执行时，可以进行响应式依赖收集（解决分支代码切换时响应式依赖收集问题）
        cleanup(effectFn)
        activeEffectStack.push(effectFn)
        onCleanupCallback?.()
        const value = fn(onCleanup)
        activeEffectStack.pop()
        return value
    }



    /**
     * 该实现存在问题，仅做参考了。
     * 当前有在执行的副作用函数时，说明是嵌套的副作用函数
     * 则将当前的副作用函数，设置为上一个副作用函数的next属性，以便在执行更新时，通过栈的上一个副作用函数获取到之前的副作用函数引用，防止创建一个新的，导致无法清理deps依赖
     * 这里有问题，如果一个副作用函数，执行了两个嵌套的副作用函数，那么next只能保存一个引用，另一个就会丢失，导致一直执行的就是第一个副作用函数。
     * 最好的解决方案其实是清理后，再重新执行，这样就不会有问题了，这需要业务自行处理清理。
     */
    // if (activeEffectStack.length > 0) {
    //     const oldEffectFn: EffectFn = Reflect.get(activeEffectStack[activeEffectStack.length - 1]!, 'next')
    //     if (oldEffectFn) {
    //         if (options?.lazy) {
    //             return oldEffectFn
    //         }
    //         oldEffectFn()
    //         return oldEffectFn
    //     }
    //     else {
    //         Reflect.set(activeEffectStack[activeEffectStack.length - 1]!, 'next', effectFn)
    //     }
    // }

    Reflect.set(effectFn, 'deps', new Set())
    Reflect.set(effectFn, 'options', options)

    /**
     * 副作用处理对象
     * 当前有在执行的副作用函数时，说明是嵌套的副作用函数，这里需要用户自行手动清理上一个副作用函数，否则会触发多次绑定
     * 用这个来解决嵌套副作用函数的问题
     */
    const effectHandle = {
        effectFn,
        /**
         * 停止当前副作用函数的监听，并清理其所有的响应式依赖
         */
        stop() {
            cleanup(effectFn)
            stop = true
        }
    }

    if (options?.lazy) {
        // 由外部控制执行
        return effectHandle
    }
    effectFn()
    return effectHandle
}

export function watchEffect(fn: (...data: any[]) => any, options?: {
    flush?: FlushType,
    scheduler?: (effectFn: EffectFn) => void,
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

    // 用户没有自定义调度器scheduler
    if (!options.scheduler) {
        if (options.flush === 'sync') {
            Reflect.set(options, 'scheduler', syncScheduler)
        }
        else {
            Reflect.set(options, 'scheduler', queueScheduler)
        }
    }

    const { effectFn, stop } = effect((onCleanup) => {
        fn(onCleanup)
    }, options)

    return {
        stop,
    }

}

/**
 * 计算属性
 * 能否支持嵌套计算属性？和watchEffect嵌套？
 * 他的清理需要手动执行吗？
 */
export function computed<T extends any>(getter: (oldValue: any) => T) {
    const origin: {
        value: T,
    } = {} as any
    Object.defineProperty(origin, '__is_computed', {
        enumerable: false,
        value: true,
    })
    let value: any
    let oldValue: any
    // 是否需要重新计算标识
    let dirty = true

    const { effectFn } = effect(() => {
        return getter(oldValue)
    }, {
        lazy: true,
        scheduler() {
            dirty = true
            // 这里触发的也是origin的副作用函数执行
            trigger(origin, 'value', 'SET');
        }
    })

    return new Proxy(origin, {

        get(target, key) {
            if (key === 'value') {
                // 访问value时，如果需要计算新的值，则执行副作用函数
                if (dirty) {
                    oldValue = value
                    /**
                     * 等于嵌套effect，但是由于effectFn都是同一个，所以没有问题，这里进行的时getter里面的依赖收集
                     */
                    value = effectFn?.()
                    dirty = false
                }
                /**
                 * 这里收集的是origin的value
                 */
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
        queueTask.add(syncScheduler)
    }

    if (options.flush === 'sync') {
        Reflect.set(options, 'scheduler', syncScheduler)
    }
    else {
        Reflect.set(options, 'scheduler', queueScheduler)
    }

    const { effectFn, stop } = effect(getter, options)

    if (options.immediate) {
        syncScheduler()
    }
    else {
        oldValue = effectFn();
    }

    return {
        stop,
    }

}


// // --------------------Set和Map响应式的依赖收集--------------------------
//
// const num = 1
//
// const objProxy = ref(num)
//
// /**
//  * ref代理
//  */
// watchEffect(() => {
//
//     console.log('objProxy.value', objProxy.value)
//
// })

// // --------------------toRef和toRefs--------------------------
//
// const obj = {
//     name: 'obj',
//     id: 1,
// }
//
// const objProxy = reactive(obj)
//
// const newObj = toRefs(objProxy)
//
// // 一个hooks函数接收一个id，当id变化时，期望重新执行
// function useIdName(id: Ref<number>) {
//     watchEffect(() => {
//         console.log('useIdName id', id.value)
//     })
// }
// // 传递的是一个值，不是一个响应式数据。且，我期望当objProxy.id变化时，能够重新执行useIdName，但是，这里的id是一个值传递，不是响应式数据，所以无法触发更新
// useIdName(toRef(objProxy, 'id'));
//
// /**
//  * ref代理
//  */
// watchEffect(() => {
//     console.log('newObj.id', newObj.id.value) // 不具有响应式依赖
// })
//
// setTimeout(() => {
//     console.log('---修改newObj.id为2，仍然会触发副作用函数---')
//     newObj.id.value = 2
// }, 5000)


// // --------------------proxyRefs--------------------------
//
// const obj = {
//     name: 'obj',
//     id: 1,
// }
//
// const objProxy = ref(obj)
//
// /**
//  * 模拟setup函数的返回值，使用proxyRefs包装
//  */
// const setup = proxyRefs({
//     objProxy,
// })
//
//
// function render($setup: any) {
//
//     console.log('render: objProxy.id', $setup.objProxy.id)
//
// }
//
// /**
//  * 模拟渲染函数的执行
//  */
//
// watchEffect(() => {
//     render(setup)
// })
//
// setTimeout(() => {
//     console.log('---修改setup.objProxy.id为2---')
//     ;(setup.objProxy as any).id = 3
// }, 3000)
//
// setTimeout(() => {
//     console.log('---修改objProxy.id为3---')
//     objProxy.value.id = 2
// }, 5000)

// // --------------------ref作为响应式对象属性时的解包--------------------------
//
// const refName = ref('obj')
// const refData = ref({
//     id: 1,
//     age: 18,
// })
//
// const obj = {
//     name: refName,
//     data: refData as any,
// }
//
// const objProxy: any = reactive(obj)
//
// watchEffect(() => {
//     console.log('自动解包ref,objProxy.name', objProxy.name)
//     console.log('自动解包ref,objProxy.data.id', objProxy.data.id)
// })
//
// watchEffect(() => {
//     console.log('自动解包ref,refName', refName.value)
//     console.log('自动解包ref,refData.id', refData.value.id)
// })
//
// setTimeout(() => {
//     console.log('---修改refName和refData.id---')
//     refName.value = 'obj-update'
//     refData.value.id = 2
//     console.log('同时，替换掉objProxy对于refName的引用')
//     objProxy.name = ref('other-obj')
// }, 3000)
//
// setTimeout(() => {
//     console.log('---修改objProxy.name和objProxy.data.id---')
//     objProxy.name = 'obj-update-2' // 赋值解包
//     objProxy.data.id = 3 // 赋值解包
// }, 5000)
//
// setTimeout(() => {
//     console.log('---修改refName---')
//     refName.value = 'obj-refName'
// }, 7000)

// --------------------ref作为响应式对象属性时的解包-数组不解包--------------------------

// const refName = ref('obj')
//
// const obj = [refName]
//
// const objProxy: any = reactive(obj)
//
// watchEffect(() => {
//     console.log('数组不解包, objProxy[0].name', objProxy[0].value)
// })
//
//
// setTimeout(() => {
//     console.log('---修改objProxy[0].name---')
//     objProxy[0].value = 'obj-update'
// }, 3000)
//
// setTimeout(() => {
//     console.log('---修改refName---')
//     refName.value = 'obj-update-2'
// }, 5000)


// // --------------------测试嵌套--------------------------
//
// const obj = {
//     id: 1,
//     name: 'zhou',
//     age: 32,
// }
//
//
// const objProxy = reactive(obj)
//
// let nestedEffectHandle1: any
// let nestedEffectHandle2: any
//
// /**
//  * 嵌套的响应式，并在更新其中某个属性时，仅触发对应的副作用函数执行
//  */
// function effectFn() {
//
//     nestedEffectHandle1?.stop()
//
//     // 嵌套的副作用函数
//     nestedEffectHandle1 = watchEffect(() => {
//         console.log('objProxy name is', objProxy.name)
//         nestedEffectHandle2?.stop()
//         nestedEffectHandle2 = watchEffect(() => {
//             console.log('objProxy age is', objProxy.age)
//         })
//
//     })
//
//     console.log('objProxy id is', objProxy.id)
//
//
// }
//
// watchEffect(effectFn)
//
// // ----------------------------------------------
//
// Reflect.set(window, 'objProxy', objProxy)


