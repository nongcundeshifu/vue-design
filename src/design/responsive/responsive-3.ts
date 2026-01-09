
// 优化响应式系统，每次执行副作用函数时，清理无用的响应式依赖并重新收集，避免分支切换时的响应式依赖出现冗余触发不必要的更新
// 它和书籍中的实现有一点点出入，大致思路是先清除副作用函数中所有关联的响应式数据中对其的依赖，然后在执行副作用函数时重新收集响应式依赖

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
    Reflect.get(currentEffect, 'deps')?.add(set)
}

/**
 * 清除副作用函数中，所有关联的响应式数据对其的依赖
 */
function cleanup(fn: EffectFn) {
    // 清除副作用函数关联的响应式数据
    const deps: Set<Set<EffectFn>> = Reflect.get(fn, 'deps')
    // 重置副作用函数关联的响应式数据集合
    deps?.forEach(set => {
        set.delete(fn)
    })
}

/**
 * 运行副作用函数，准备进行响应式依赖收集工作
 */
function runEffect(fn: EffectFn) {
    // 赋值currentEffect，保证副作用函数执行时，可以进行响应式依赖收集（解决分支代码切换时响应式依赖收集问题）
    currentEffect = fn
    cleanup(fn)
    Reflect.set(fn, 'deps', new Set())
    fn()
    currentEffect = null
}

// 触发响应式对象的副作用函数执行
function trigger<T extends Record<string | symbol, any>>(target: T, key: string | symbol) {
    const set = new Set(bucket.get(target)?.get(key))

    set.forEach(fn => {
        // 解决分支代码切换时响应式依赖收集问题
        runEffect(fn)
    })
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
    runEffect(fn)
}

const obj = {
    id: 1,
    name: 'zhou'
}


const objProxy = createProxy(obj)

/**
 * 现在，当id为1时，name属性会被访问，从而建立响应式依赖关系
 * 后续更新id的值不为1时，name属性不会被访问，因此不会建立依赖关系。（实现方式就是清除依赖后再重建）
 */
function effect() {
    const name = objProxy.id === 1 ? objProxy.name : 'default name'
    console.log('objProxy name is', name)
}

watchEffect(effect)

Reflect.set(window, 'objProxy', objProxy)

