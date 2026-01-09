
/**
 * 优化响应式系统，将响应式对象特定属性和副作用函数之间关联
 * 问题：在副作用函数执行时，不会触发新的响应式依赖收集，因为它仅仅只是副作用函数执行，其currentEffect为空
 */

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

// 临时保存当前正在执行的副作用函数本身，方便让响应式对象和副作用函数进行关联
let currentEffect: EffectFn | null = null

// 代码抽离：追踪和关联响应式对象的副作用函数，依赖收集
function track<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    // 提前返回，如果不需要响应式依赖收集
    if (!currentEffect) {
        return
    }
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
    set.add(currentEffect)
}

// 触发响应式对象的副作用函数执行
function trigger<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    const set = bucket.get(target)?.get(key)
    set?.forEach(fn => fn())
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
            // 用来处理麻烦的ts类型编写
            Reflect.set(target, key, value)
            trigger(target, key);
            return true
        }
    })
}

// 通过currentEffect变量，来告诉响应式数据，当前执行的副作用函数是谁
function watchEffect(fn: (...data: any[]) => any) {
    currentEffect = fn
    fn()
    currentEffect = null
}

const obj = {
    id: 1,
    name: 'zhou'
}

const config = {
    type: 'es'
}

const objProxy = createProxy(obj)
const configProxy = createProxy(config)

function effect() {
    const id = objProxy.id
    const name = objProxy.name
    console.log('effect obj: id - ', id)
    console.log('effect obj: name - ', name)
}

function effectId() {
    const id = objProxy.id
    const idStr = 'effect obj: id，第二次 ' + objProxy.id
    console.log('effect obj: id - ', id)
    console.log(idStr)
}

watchEffect(effect)
watchEffect(effectId)

function effectConfig() {
    const type = configProxy.type
    console.log('effect config: type - ', type)
}

watchEffect(effectConfig)

Reflect.set(window, 'objProxy', objProxy)
Reflect.set(window, 'configProxy', configProxy)

