/**
 * 渲染器实现：Transition组件实现
 */

import {
    ref,
    watchEffect,
    reactive,
    type EffectFn,
    shallowReactive,
    proxyRefs,
    toRaw, computed, shallowRef
} from "../responsiveObjects/responsive-object-6"

/**
 * 子节点类型。如果是组件，则他可以是一个key-Function类型，表示渲染插值slots
 */
type Children = string | VNode[] | { [key: string]: Function }


type VNode = {
    type: string | symbol | object
    props?: Record<string, any>
    children?: Children
    key?: any
    isLoop?: boolean

    // 虚拟dom对应的真实dom
    el?: any
    // 组件类型虚拟dom对应的组件实例
    componentInstance?: ComponentInstance

    /**
     * 特殊标识
     */
    // 是否已经挂载
    keptAlive?: boolean
    // 是否被缓存的组件，如果是，则不要真正卸载
    shouldKeepAlive?: boolean
    // KeepAlive组件的实例（让被缓存的组件可以访问到其实例）
    keepAliveInstance?: ComponentInstance
    // 是否应该被Teleport处理
    shouldTeleport?: boolean

    // transition相关的生命周期钩子函数，它和dom的生命周期钩子有区别吗？或者说它用来专门处理过渡动画
    transition?: {
        beforeEnter?: (el: any) => void
        enter?: (el: any, performInsert: () => void) => void
        leave?: (el: any, performRemove: () => void) => void
    }

}
type Container = any

// 文本节点标识
export const Text = Symbol("Text")
// 注释节点（可以用于v-if等场景的优化）
export const Comment = Symbol("Comment")
// 片段类型的节点，其children必须是VNode数组
export const Fragment = Symbol("Fragment")

type ElementAPI = {
    createElement: (type: string) => any
    createTextElement: (data: string) => any
    createCommentElement: (data: string) => any
    // 设置文本节点的文本
    setTextElement: (el: any, text: string) => void
    // 设置注释节点的文本内容
    setCommentElement: (el: any, text: string) => void
    // 这个是设置元素节点的文本内容(即等同于将节点的子元素全部替换为一个文本节点)
    setElementTextContent: (el: any, text: string) => void
    // 插入el到parent中，如果包含了anchor参数，则表明插入到anchor前面
    insert: (el: any, parent: any, anchor?: any) => void
    /**
     * 这里不直接使用dom的setAttribute方法，因为它本身并不适用于所有平台，且dom属性和属性的对应关系并不完全一致
     */
    patchProps: (el: any, key: string, value: any) => void
    // 删除自身
    remove: (el: any) => void
    // querySelector
    querySelector: (selectors: string) => any
}

/**
 * 用于在render内部暴露给process的方法
 */
type ProcessInternals = {
    elementAPI: ElementAPI
    patch: any
    patchChildren: any
    move: any
}

/**
 * 组件实现
 */
type Component = {
    name: string
    data?: () => any
    render?: (_ctx: any, _cache: any[], $props: any, $setup: any) => VNode
    props?: Record<string, any>
    emit?: Record<string, any>
    /**
     * setup函数，代替data和render
     */
    setup?: (props: any, setupContext: any) => (() => VNode) | Record<string, any>
    /**
     * 组件生命周期
     */
    beforeCreate?: () => void
    created?: () => void
    beforeMount?: () => void
    mounted?: () => void
    beforeUpdate?: () => void
    updated?: () => void
    beforeUnMount?: () => void
    unMounted?: () => void

    /**
     * 一些特殊属性标识
     */
    __isKeepAlive?: boolean
    __isTeleport?: boolean
    __isTransition?: boolean
    /**
     * 组件自己的处理函数，给一些内置组件自行实现其渲染逻辑使用
     */
    process?: (oldVNode: VNode | null, newVNode: VNode, container: any, anchor?: any, internals?: ProcessInternals) => void

}
type ComponentInstance = {
    state?: any
    isMounted: boolean
    _subTree: VNode | null
    props: Record<string, any>
    attrs: Record<string, any>
    _name: string
    vNode: VNode
    slots: Record<string, Function>
    effectHandle: any

    /**
     * 组件生命周期钩子函数
     */
    beforeCreate: Function[],
    created: Function[],
    beforeMount: Function[],
    mounted: Function[],
    beforeUpdate: Function[],
    updated: Function[],
    beforeUnMount: Function[],
    unMounted: Function[],

    /**
     * 一些特殊属性
     */

    /**
     * KeepAlive组件相关上下文
     */
    keepAliveCtx?: {
        move: (vNode: VNode, container: any, anchor?: any) => void
        createElement: (type: string) => any
    }
    // 不活跃时调用的方法
    _deActivate?: (vNode: VNode) => any
    // 活跃时调用的方法
    _activate?: (vNode: VNode, container: any, anchor: any) => any

}

/**
 * 存储当前正在创建的组件
 */
let currentInstance: ComponentInstance | null

function setCurrentInstance(instance: ComponentInstance | null) {
    currentInstance = instance
}
export function getCurrentInstance() {
    return currentInstance
}

/**
 * 一些生命周期函数
 */
function onMounted(fn: () => void) {
    const instance = getCurrentInstance()
    if (instance) {
        instance.mounted.push(fn)
    }
    else {
        console.error('请再setup中同步调用onMounted方法')
    }
}

function onUpdated(fn: () => void) {
    const instance = getCurrentInstance()
    if (instance) {
        instance.updated.push(fn)
    }
    else {
        console.error('请再setup中同步调用onUpdated方法')
    }
}

function onUnMounted(fn: () => void) {
    const instance = getCurrentInstance()
    if (instance) {
        instance.unMounted.push(fn)
    }
    else {
        console.error('请再setup中同步调用onUnMounted方法')
    }
}



/**
 * 创建渲染器
 * 基于虚拟dom数据结构进行渲染
 * 目前仅实现浏览器的dom渲染
 * 可支持不同平台的渲染
 */
function createRenderer(options: {
    elementAPI: ElementAPI
}) {

    const { elementAPI } = options

    /**
     * 挂载元素（dom）类型
     */
    function mountElement(vNode: VNode, container: Container, anchor?: any) {

        const { type, props, children } = vNode
        const el = elementAPI.createElement(type as string)
        vNode.el = el



        // 处理子节点
        if (typeof children === 'string') {
            elementAPI.setElementTextContent(el, children)
        } else if (Array.isArray(children)) {
            children.forEach((childVNode) => {
                /**
                 * 递归调用patch进行挂载
                 * 这里不需要anchor
                 */
                patch(null, childVNode as VNode, el)
            })
        }

        /**
         * TODO：处理属性
         */
        if (props) {
            for (const key in props) {
                elementAPI.patchProps(el, key, props[key])
            }
        }
        vNode.transition?.beforeEnter?.(vNode.el)

        /**
         * 处理Transition动画组件，交由动画函数自己决定何时插入到页面中
         */
        if (!vNode.transition) {
            /**
             * 挂载到容器上。这里拥有先后顺序，如果它早于子节点挂载，则该节点已经在页面中了，否则则是最后添加到页面中
             * 这在对于组件去执行mounted时决定子节点能否够获取到真实dom的位置有影响。因为这种情况下，它仅仅代表子组件的内容，插入到了父组件的dom中
             * 并不一定能挂载到了真实的页面上。
             */
            elementAPI.insert(el, container, anchor)
        }
        else {
            vNode.transition?.enter?.(vNode.el, () => {
                elementAPI.insert(el, container, anchor)
            })
        }


    }

    /**
     * 卸载元素（dom类型）
     */
    function unMountElement(vNode: VNode) {
        if (vNode) {
            const { el } = vNode
            // 如果有动画处理，则需要等动画结束后再删除
            if (vNode.transition) {
                vNode.transition.leave?.(el, () => {
                    elementAPI.remove(el)
                })
            }
            else {
                elementAPI.remove(el)
            }
        }
    }

    /**
     * diff算法，直接对比长度不一致的情况（其实后续只有长度一致的情况）
     */
    function diffList(oldVNodeChildren: VNode[], newVNodeChildren: VNode[], container: Container) {
        // -------------分割---------------
        // 这是假的，全部清空后再添加新的
        // oldVNodeChildren.forEach(childVNode => {
        //     unMountElement(childVNode)
        // })
        // newVNodeChildren.forEach(childVNode => {
        //     patch(null, childVNode, container)
        // })
        // -------------分割---------------

        /**
         * 长度不一致时的更新（不考虑顺序，即不移动）
         * 1. 新旧的长度一致
         * 2. 新节点长度大于旧节点长度，需要添加新节点
         * 3. 新节点长度小于旧节点长度，需要删除多余的旧节点
         */
        const oldLength = oldVNodeChildren.length
        const newLength = newVNodeChildren.length
        if (newLength === oldLength) {
            for (let i = 0; i < newLength; i++) {
                // 长度一致，一一对应去更新子节点。注意位置
                patch(oldVNodeChildren[i]!, newVNodeChildren[i]!, container, oldVNodeChildren[i + 1]?.el || null)
            }
        }
        else if (newLength > oldLength) {
            // 新节点更多，先更新重叠部分
            for (let i = 0; i < oldLength; i++) {
                patch(oldVNodeChildren[i]!, newVNodeChildren[i]!, container)
            }
            // 新增部分
            for (let j = oldLength; j < newLength; j++) {
                patch(null, newVNodeChildren[j]!, container)
            }
        }
        else {
            // 旧节点更多，先更新重叠部分
            for (let i = 0; i < newLength; i++) {
                patch(oldVNodeChildren[i]!, newVNodeChildren[i]!, container)
            }
            // 移除多余部分
            for (let j = newLength; j < oldLength; j++) {
                unMount(oldVNodeChildren[j]!)
            }
        }
    }

    /**
     * 简单diff算法实现
     * 处理for循环生成的节点的diff
     * 支持节点复用和移动
     */
    function diffSimple(oldVNodeChildren: VNode[], newVNodeChildren: VNode[], container: Container) {


        // -------------分割---------------

        /**
         * 实现带有移动的节点复用diff
         */
            // 表示新节点最大的实际dom节点的位置
        let lastIndex = 0
        const oldLength = oldVNodeChildren.length
        const newLength = newVNodeChildren.length
        for (let i = 0; i < newLength; i++) {
            const newVNode = newVNodeChildren[i]!

            let find = false
            for (let j = 0; j < oldLength; j++) {
                const oldVNode = oldVNodeChildren[j]!
                // 找到key相同的节点进行复用
                if (newVNode.key === oldVNode.key) {
                    find = true
                    // 利用这两个节点进行patch补丁更新（因为key相同，则肯定复用旧节点的dom，则不会执行挂载，也就不会移动了）
                    patch(oldVNode, newVNode, container)
                    // 判断是否需要移动
                    if (j < lastIndex) {

                        // 将该旧节点的实际dom移动到上一个newVNode节点下面
                        const lastVNode = newVNodeChildren[i - 1]!
                        /**
                         * insert的第二个参数表示参考节点，即将el插入到该参考节点的前面
                         * 如果参考节点为null，则表示插入到父节点的最后面
                         */
                        elementAPI.insert(newVNode.el, container, lastVNode.el!.nextSibling)
                    }
                    else {
                        lastIndex = j
                    }
                    break
                }

            }
            // 为在oldVNode中未找到可以复用的旧节点
            if (!find) {
                /**
                 * 需要插入newVNodeChildren[i - 1]上一个节点的后面
                 */
                const prev = newVNodeChildren[i - 1]!
                // 没有上一个节点，则需要插入到最前面
                let anchor = prev ? prev.el!.nextSibling : container.firstChild
                patch(null, newVNode, container, anchor)
            }


        }

        /**
         * 最后删除旧节点中多余的节点
         * 判断旧节点中哪些节点在新节点中不存在（通过key）
         */
        for (let j = 0; j < oldLength; j++) {
            const oldVNode = oldVNodeChildren[j]!
            let find = false
            for (let i = 0; i < newLength; i++) {
                const newVNode = newVNodeChildren[i]!
                if (newVNode.key === oldVNode.key) {
                    find = true
                    break
                }
            }
            if (!find) {
                // 说明该旧节点在新节点中不存在，卸载该节点
                unMount(oldVNode)
            }
        }

    }

    /**
     * 双端diff算法
     */
    function doubleEndedDiff(oldVNodeChildren: VNode[], newVNodeChildren: VNode[], container: Container) {
        const oldVNodeKeyMap = new Map<string, {
            vNode: VNode,
            index: number,
        }>()

        /**
         * 预处理旧节点列表
         */
        for (let i = 0; i < oldVNodeChildren.length; i++) {
            oldVNodeKeyMap.set(oldVNodeChildren[i]!.key, {
                vNode: oldVNodeChildren[i]!,
                index: i,
            })
        }

        const oldVNodeChildrenCopy: (VNode | undefined)[] = [...oldVNodeChildren]
        const newVNodeChildrenCopy: (VNode | undefined)[] = [...newVNodeChildren]

        // 双端索引
        let oldStartIdx = 0
        let oldEndIdx = oldVNodeChildrenCopy.length - 1
        let newStartIdx = 0
        let newEndIdx = newVNodeChildrenCopy.length - 1

        /**
         * 循环比较新旧节点的头尾节点，直到有一方遍历完为止
         * 以新节点列表的两端组成一个范围，并以开头和结尾两个节点，去判断旧节点列表的头尾节点是否命中，从而识别出开头变结尾，结尾变开头的情况（在所在的范围）
         * 从而只移动开头和结尾的节点，然后两边范围缩小后再次对比，从而解决可能由于一个元素从开头变成结尾或者从结尾变成开头所导致的元素错位问题，避免无效移动
         * 它等于能够把错位的元素给恢复过来进行对比。
         * 而如果新节点列表范围的开始和结束节点都没有对比成功，则按照简单diff算法的方式从遍历去找旧节点列表是否存在一样的key，此时缩小的只有新节点列表的范围，旧节点列表的范围不会变化
         *  这也是其中的一个问题，A B C D E变成 D A B C F时，由于会频繁触发类似简单diff，从而导致频繁的移动（无法识别移动D到开头的情况），从而影响性能（因为都不匹配时，只会前进新节点列表的开头）
         * 且不管有没有找到，对于旧节点列表所在的范围内的节点来说，其真实的dom的相对顺序都不会改变
         * 因为如果找到了，也会将对应的旧节点列表的节点所在的真实dom给移动到这个范围之外，并把这个找到的旧节点给设置为undefined，不会出现在后续的对比中
         * 这里的重在于，在新旧列表的两个端中，其表示的范围内的节点是被视为没有被排序的，而在范围之外的节点，是已经被排序了的，且具有相对顺序。
         * 而且旧节点列表的所在的端范围所对应的真实dom的顺序性在其范围的迭代中是不会更改的，所以，在实现移动时，可以以旧节点列表的端点范围为参考进行移动
         */
        while (oldStartIdx <= oldEndIdx && newStartIdx <= newEndIdx) {

            const oldStartVNode = oldVNodeChildrenCopy[oldStartIdx]
            const oldEndVNode = oldVNodeChildrenCopy[oldEndIdx]
            const newStartVNode = newVNodeChildrenCopy[newStartIdx]
            const newEndVNode = newVNodeChildrenCopy[newEndIdx]

            /**
             * 跳过已经处理过的节点
             */
            if (!oldStartVNode) {
                oldStartIdx++
                continue
            }
            if (!oldEndVNode) {
                oldEndIdx--
                continue
            }
            if (!newStartVNode) {
                newStartIdx++
                continue
            }
            if (!newEndVNode) {
                newEndIdx--
                continue
            }

            /**
             * 4个端点，4种分支对比情况
             */
            if (oldStartVNode.key === newStartVNode.key) {
                /**
                 * 旧头和新头对比命中
                 * 此时不需要移动，因为在其所在的旧节点所在的真实dom范围中，它本身的顺序是正确的
                 */
                patch(oldStartVNode, newStartVNode, container)
                oldStartIdx++
                newStartIdx++

            }
            else if (oldEndVNode.key === newEndVNode.key) {
                /**
                 * 旧尾和新尾对比命中
                 * 此时不需要移动
                 */
                patch(oldEndVNode, newEndVNode, container)
                oldEndIdx--
                newEndIdx--

            }
            else if (oldStartVNode.key === newEndVNode.key) {
                /**
                 * 旧头和新尾对比命中
                 * 说明在当前列表范围中，旧节点的第一个节点需要移动到当前列表范围最后一个节点的位置
                 */
                patch(oldStartVNode, newEndVNode, container)
                elementAPI.insert(newEndVNode.el, container, oldEndVNode.el!.nextSibling)

                oldStartIdx++
                newEndIdx--

            }
            else if (oldEndVNode.key === newStartVNode.key) {
                /**
                 * 旧尾和新头对比命中
                 * 表示在当前列表范围中，旧节点的最后一个节点需要移动到当前列表范围第一个节点的位置
                 * 可以放到新节点的上一个节点后面，也可以放到oldStart节点前面
                 */
                patch(oldEndVNode, newStartVNode, container)
                // /**
                //  * 移动
                //  */
                // const prev = newVNodeChildrenCopy[newStartIdx - 1]
                // const anchor = prev ? prev.el!.nextSibling : container.firstChild
                // elementAPI.insert(newStartVNode.el, container, anchor)

                /**
                 * 或者这样移动，和上面二选一
                 * 其等价的原因在于，我只要保证它对于新节点列表目前的端点范围内的所有节点位置靠前即可
                 * 此时在整个端点范围内，不存在位置更靠后的新节点列表节点会比第一个旧节点列表范围节点位置更靠前（因为如果靠前，则已经被处理掉了）
                 */
                elementAPI.insert(newStartVNode.el, container, oldStartVNode.el)

                oldEndIdx--
                newStartIdx++
            }
            else {
                /**
                 * 未命中的其他情况。
                 * 此时找新列表的第一个节点在旧列表中的位置，移动到上一个新节点的后面即可（上一个新节点的位置已经确定）
                 * 移动最后一个可以吗？貌似不行，因为最后一个新节点的上一个节点新节点的位置还未确定。或者移动到下一个节点的前面？
                 */
                const moveVNode = oldVNodeKeyMap.get(newStartVNode.key)

                /**
                 * 旧节点列表存在时需要移动，否则新增
                 */
                if (moveVNode) {
                    patch(moveVNode.vNode, newStartVNode, container)
                    elementAPI.insert(newStartVNode.el, container, oldStartVNode.el)

                    /**
                     * 该旧节点已经被处理，则设置为undefined
                     */
                    oldVNodeChildrenCopy[moveVNode.index] = undefined

                }
                else {
                    // 旧节点列表不存在，则新增
                    patch(null, newStartVNode, container, oldStartVNode.el)
                }
                newStartIdx++
            }

        }
        /**
         * 处理遍历结束后剩余的节点
         * 1. 新节点还有剩余节点，说明是新增节点
         * 2. 旧节点还有剩余节点，说明是删除节点
         */
        if (newStartIdx <= newEndIdx) {
            // 新增
            for (let i = newStartIdx; i <= newEndIdx; i++) {
                const prev = newVNodeChildrenCopy[i - 1]
                const anchor = prev ? prev.el!.nextSibling : container.firstChild
                patch(null, newVNodeChildrenCopy[i]!, container, anchor)
            }
        }
        if (oldStartIdx <= oldEndIdx) {
            // 删除
            for (let i = oldStartIdx; i <= oldEndIdx; i++) {
                const vNode = oldVNodeChildrenCopy[i]
                if (vNode) {
                    unMount(vNode)
                }
            }
        }

    }

    /**
     * 快速diff
     * 基于最长递增子序列算法实现
     */
    function fastDiff(oldVNodeChildren: VNode[], newVNodeChildren: VNode[], container: Container) {


        /**
         * 清除掉不需要移动的前缀节点
         */
        let startIdx = 0
        while (startIdx < oldVNodeChildren.length && startIdx < newVNodeChildren.length) {
            const oldVNode = oldVNodeChildren[startIdx]!
            const newVNode = newVNodeChildren[startIdx]!
            if (oldVNode.key === newVNode.key) {
                patch(oldVNode, newVNode, container)
                startIdx++
            }
            else {
                break
            }
        }
        /**
         * 清除掉不需要移动的后缀节点
         * 新 旧
         * A  A
         * B  B
         *    E
         *    Z
         * C  C
         * D  D
         */
        let oldEndIdx = oldVNodeChildren.length - 1
        let newEndIdx = newVNodeChildren.length - 1
        while (oldEndIdx >= startIdx && newEndIdx >= startIdx) {
            const oldVNode = oldVNodeChildren[oldEndIdx]!
            const newVNode = newVNodeChildren[newEndIdx]!
            if (oldVNode.key === newVNode.key) {
                patch(oldVNode, newVNode, container)
                oldEndIdx--
                newEndIdx--
            }
            else {
                break
            }
        }



        if (oldEndIdx < startIdx && newEndIdx >= startIdx) {
            /**
             * 旧节点被处理完，则处理新节点中间多出来的节点
             */
            for (let i = startIdx; i <= newEndIdx; i++) {
                patch(null, newVNodeChildren[i]!, container, newVNodeChildren[newEndIdx + 1]?.el || null)
            }
        }
        else if (newEndIdx < startIdx && oldEndIdx >= startIdx) {
            /**
             * 新节点被处理完，则处理旧节点中间多出来的节点
             */
            for (let i = startIdx; i <= oldEndIdx; i++) {
                unMount(oldVNodeChildren[i]!)
            }
        }
        else if (newEndIdx >= startIdx && oldEndIdx >= startIdx) {
            /**
             * 新节点和旧节点中间部分都还有节点
             * 使用最长递增子序列算法，处理剩余需要移动的节点
             */

            /**
             * 构建新节点列表中剩余未处理的节点的在旧列表中的位置数组
             */
            const source: number[] = new Array(newEndIdx - startIdx + 1).fill(-1)
            /**
             * 构建旧节点列表的map
             */
            const newVNodeKeyMap = new Map<string, number>()
            for (let i = startIdx; i <= newEndIdx; i++) {
                newVNodeKeyMap.set(newVNodeChildren[i]!.key, i)
            }

            // 判断是否需要移动元素
            let move = false
            // 用来标识处理的新节点列表，已处理的最大位置，只要出现了交叉（即小于它，则说明需要位置发生了交换，则需要移动）
            let pos = 0
            /**
             * 这里遍历旧节点列表，找到在新节点列表中存在的节点，如果没有找到则说明是需要删除的节点
             */
            for (let i = startIdx; i <= oldEndIdx; i++) {
                const oldVNode = oldVNodeChildren[i]!
                const newVNodeKeyIndex = newVNodeKeyMap.get(oldVNode.key)
                if (newVNodeKeyIndex !== undefined) {
                    patch(oldVNode, newVNodeChildren[newVNodeKeyIndex]!, container)
                    source[newVNodeKeyIndex - startIdx] = i
                    // 判断是否需要移动

                    if (newVNodeKeyIndex < pos) {
                        // 说明出现了交叉，需要移动
                        move = true
                    }
                    else {
                        pos = newVNodeKeyIndex
                    }

                }
                else {
                    unMount(oldVNode)
                }
            }

            if (move) {
                /**
                 * 找到source的最长递增子序列
                 */
                const lisSource = lis(source)

                /**
                 * 移动节点
                 * 使用两个索引，代表lisSource和source数组
                 * 前从后向前遍历，这样可以减少找到插入元素锚点的复杂度(因为只需要找到它的下一个节点即可）
                 * 且两个索引前进时，如果相等，则表明其在最长递增子序列中，无需移动，两个索引都前进
                 */
                let lisEndIdx = lisSource.length - 1
                let sourceEndIdx = source.length - 1
                for (let i = sourceEndIdx; i >= 0; i--) {
                    const v = source[i]!
                    if (v === -1) {
                        // 新增
                        patch(null, newVNodeChildren[i + startIdx]!, container, newVNodeChildren[i + startIdx + 1]?.el || null)
                    }
                    else if (i === lisSource[lisEndIdx]) {
                        lisEndIdx--
                    }
                    else {
                        // 不存在于最长递增子序列中，说明需要移动
                        elementAPI.insert(newVNodeChildren[i + startIdx]!.el, container, newVNodeChildren[i + startIdx + 1]?.el || null)
                    }
                }
            }




        }



    }

    /**
     * 给虚拟dom的子节点打补丁，支持字符串、数组和空三种情况
     */
    function patchChildren(oldVNode: VNode, newVNode: VNode, container: Container) {

        // 新节点是字符串
        if (typeof newVNode.children === 'string') {
            if (Array.isArray(oldVNode.children)) {
                // 逐个卸载
                oldVNode.children.forEach(childVNode => {
                    unMount(childVNode)
                })
            }
            /**
             * 只有新旧子节点不相等时，才更新文本内容
             */
            if (newVNode.children !== oldVNode.children) {
                elementAPI.setElementTextContent(container, newVNode.children)
            }
        }
        else if (Array.isArray(newVNode.children)) {
            // 新子节点是数组且旧子节点也是数组，涉及到核心的diff算法
            if (Array.isArray(oldVNode.children)) {

                // 记得处理某一个数组可能为空的情况，此时没有必要执行diff
                // 下面这个看似美好，但是如果没有正确处理v-if和v-for同时使用这种场景，直接使用fastDiff则会有bug（没有包装v-for到一个空的虚拟节点中）
                if (newVNode.isLoop) {
                    // diffSimple(oldVNode.children, newVNode.children, container)
                    // doubleEndedDiff(oldVNode.children, newVNode.children, container)
                    fastDiff(oldVNode.children, newVNode.children, container)
                }
                else {
                    diffList(oldVNode.children, newVNode.children, container)
                }
            }
            else {
                // 旧子节点是字符串或者为空
                elementAPI.setElementTextContent(container, '')
                newVNode.children.forEach(childVNode => {
                    patch(null, childVNode, container)
                })
            }
        }
        else {
            // 新子节点为空，则只需要卸载旧子节点即可
            if (Array.isArray(oldVNode.children)) {
                oldVNode.children.forEach(childVNode => {
                    unMount(childVNode)
                })
            }
            else if (typeof oldVNode.children === 'string') {
                elementAPI.setElementTextContent(container, '')
            }
        }

    }

    /**
     * 给dom类型的vNode打补丁
     * 它主要是更新属性，以及调用patchChildrenElement更新子节点
     */
    function patchElement(oldVNode: VNode, newVNode: VNode) {
        // 复用已经存在的dom
        const el = newVNode.el = oldVNode.el
        /**
         * 更新属性
         */
        const newProps = newVNode.props || {}
        const oldProps = oldVNode.props || {}
        /**
         * 先将新的props设置到dom上
         */
        for (const key in newProps) {
            if (newProps[key] !== oldProps[key]) {
                elementAPI.patchProps(el, key, newProps[key])
            }
        }
        // 再将旧的props中不存在于新的props中的属性删除
        for (const key in oldProps) {
            if (!(key in newProps)) {
                elementAPI.patchProps(el, key, null)
            }
        }

        // 更新子节点
        patchChildren(oldVNode, newVNode, el)
    }


    /**
     * 卸载组件
     */
    function unMountComponent(vNode: VNode) {
        const instance = vNode.componentInstance!
        if (instance._subTree) {
            // 如果是被keepAlive缓存的组件，不要真正卸载
            if (vNode.shouldKeepAlive) {
                const keepAliveInstance = vNode.keepAliveInstance
                keepAliveInstance?._deActivate?.(vNode)
            }
            else {
                instance.effectHandle?.stop?.()
                instance.beforeUnMount.forEach(fn => fn())
                unMount(instance._subTree!)
                instance.unMounted.forEach(fn => fn())
            }

        }

    }

    /**
     * 组件的render渲染函数副作用执行的任务队列
     * 实现思路：基于一个任务队列，当需要执行时，将副作用函数添加到任务队列中，然后通过微任务的方式执行队列中的副作用函数
     */
    const queueJob = {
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

    /**
     * 解析组件的props
     * 也会处理组件事件
     */
    function resolveProps(propsOptions: Record<any, any> = {}, vNodeProps: any = {}) {

        const props: any = {}
        const attrs: any = {}

        for (let key in vNodeProps) {

            /**
             * 如果是在propsOptions定义的props属性，都会作为props传递给组件（不管是不是on开头）
             */
            if (key in propsOptions) {
                props[key] = vNodeProps[key]
            }
            else if (!key.startsWith('on')) {
                // 这里建非事件类型的其他属性放到attrs中
                attrs[key] = vNodeProps[key]
            }

        }

        Object.defineProperty(props, '__is_props', {
            enumerable: false,
            value: true,
        })

        return [
            props,
            attrs,
        ]
    }

    /**
     * 挂载组件
     * 创建实例：包括组件状态
     * 创建Effect副作用函数进行更新
     * 执行声明周期
     */
    function mountComponent(vNode: VNode, container: Container, anchor?: any) {

        const component = vNode.type as Component

        const { data, beforeCreate, created, beforeMount, mounted, beforeUpdate, updated, props: propsOptions, setup } = component


        beforeCreate?.call(undefined);

        const [props, attrs] = resolveProps(propsOptions, vNode.props)


        const scheduler = (effectFn: EffectFn) => {
            queueJob.add(effectFn)
        }

        /**
         * 处理slots插槽
         */
        const slots = vNode.children as Record<string, Function> || {}

        /**
         * 选项式API中data转换过来的state
         */
        const state = data ? reactive(data()) : undefined

        /**
         * 创建组件实例，他本质上和VNode的el属性是一样的，可以用来判断是否是更新还是创建
         * 同时保存了组件的数据状态，用于后续的组件更新，从而保持组件状态的一致性
         */
        const instance: ComponentInstance = {
            _name: component.name,
            state,
            /**
             * 这里需要处理其响应式数据
             * 由于父组件更新时，子组件的props会被更新到最新值，不能在这里创建为只读的。
             * 那么在子组件的render中使用props时，如果props更新了，那么render会重新执行
             */
            props: shallowReactive(props),
            attrs,
            slots,
            isMounted: false,
            _subTree: null,
            vNode,
            beforeCreate: [],
            created: [],
            beforeMount: [],
            mounted: [],
            beforeUpdate: [],
            updated: [],
            beforeUnMount: [],
            unMounted: [],
            effectHandle: null
        }

        if (beforeMount) {
            instance.beforeMount.push(beforeMount)
        }
        if (mounted) {
            instance.mounted.push(mounted)
        }
        if (beforeUpdate) {
            instance.beforeUpdate.push(beforeUpdate)
        }
        if (updated) {
            instance.updated.push(updated)
        }

        const isKeepAlive = component.__isKeepAlive

        if (isKeepAlive) {
            instance.keepAliveCtx = {
                /**
                 * 处理节点的移动，用于激活和非激活
                 */
                move(vNode: VNode, container: any, anchor: any) {
                    elementAPI.insert(vNode.el, container, anchor)
                },
                createElement: elementAPI.createElement,
            }
        }

        vNode.componentInstance = instance


        /**
         * 处理事件派发
         * event：事件名称
         * payload：事件参数
         */
        function emit(event: string, ...payload: any[]) {
            // 例如：event是change，则eventName会变成onChange
            const eventName = `on${event[0]!.toUpperCase() + event.slice(1)}`
            const vNodeProps = instance.vNode.props || {}
            /**
             * 从组件实例的原始props中去找到匹配的属性值（这里如果从组件实例中的props去找，则如果用户在watchEffect中触发，则会将该响应式数据作为依赖）
             */
            const handler = vNodeProps[eventName]
            if (typeof handler === 'function') {
                handler(...payload)
            }
            else if (Array.isArray(handler)) {
                handler.forEach((handle) => handle(...payload))
            }
            else {
                console.error(`组件事件不存 event: ${event}`)
            }
        }


        created?.call(undefined)

        /**
         * 处理setup函数
         */
        let render = component.render
        /**
         * setup函数上下文
         */
        const setupContext = {
            attrs,
            emit,
            slots,
        }
        let setupState: any = null
        if (setup) {
            // 设置当前组件实例
            setCurrentInstance(instance)
            /**
             * TODO：这里传递的props是可写的，由于响应式那边对于shallowReactive无法嵌套创建一个响应式代理，所以无法再对props进行包装
             * 只能手动处理，这里使用Proxy进行一次代理，拦截对props的修改操作，从而实现props的只读效果
             */
            const setupResult = setup(new Proxy(instance.props, {
                set(): boolean {
                    console.warn('不能直接修改props属性')
                    return true
                }
            }), setupContext)
            if (typeof setupResult === 'function') {
                render = setupResult as () => VNode
            }
            else {
                setupState = proxyRefs(setupResult || {})
            }
            // 恢复
            setCurrentInstance(null)
        }

        /**
         * 封装组件上下文（这里是选项式API的上下文）
         * 使用代理封装
         */
        const renderContext = new Proxy(instance, {
            get(target, key) {
                if (key === '$slots') {
                    return slots
                }
                if (state && (key in target.state)) {
                    return Reflect.get(state, key)
                }
                else if (setupState && (key in setupState)) {
                    return Reflect.get(setupState, key)
                }
                else if (key in target.props) {
                    return Reflect.get(target.props, key)
                }
                return Reflect.get(target, key)
            },
            set(target, key, value) {
                /**
                 * props是只读的
                 */
                if (key === 'props' || key === 'attrs' || key === 'state' || key === '$slots') {
                    console.warn(`不能直接修改 ${String(key)} 属性`)
                    return true
                }
                if (state && (key in target.state)) {
                    Reflect.set(target.state, key, value)
                }
                else if (setupState && (key in setupState)) {
                    Reflect.set(setupState, key, value)
                }
                else if (key in target.props) {
                    console.warn(`不能直接修改props ${String(key)} 属性`)
                }
                else {
                    Reflect.set(target, key, value)
                }
                return true
            },
        })

        // 缓存
        const cache: any[] = []

        /**
         * 这里应该只是在子组件自身的依赖的响应式数据更新时，才会重新触发该组件的渲染
         * 父组件的更新不会通过这里触发子组件的更新，而是其他地方
         */
        instance.effectHandle = watchEffect(() => {

            const instance = vNode.componentInstance!

            /**
             * TODO：注意，这里渲染出来的subTree可能和旧的完全不一样（例如两个组件之间的v-if切换渲染），那么旧需要重新获取anchor来确保插入的位置正确
             * 修复例如Transition或者组件的subTree根节点是一个组件，切使用v-if时，会使用到该newAnchor。此时需要卸载旧组件，重新插入新组件
             */
            const subTree = render!.call(renderContext, renderContext, cache, instance.props, setupState)
            /**
             * TODO：注意，这里仍然有问题，如果它是一个Fragment，那么anchor的获取就不准确了
             */
            const newAnchor = anchor ? anchor : instance.vNode.el?.nextSibling
            /**
             * 组件可能存在transition动画属性，需要继承给子树中的根节点
             */
            if (instance.vNode?.transition) {
                subTree.transition = instance.vNode.transition
            }

            /**
             * 如果组件已经挂载了，那么基于旧组件进行更新，而非重新创建
             * 这样可以服用旧组件实例的内容
             * 这里的钩子触发，由于更新子组件是通过异步任务队列的方式进行的（隐式更新props），所以会在下一次事件循环时触发，所以这里的生命周期钩子函数顺序有出入。
             */
            if (instance.isMounted) {

                const _subTree = instance._subTree!
                instance.beforeUpdate.forEach(fn => fn())

                patch(_subTree, subTree, container, newAnchor)
                /**
                 * 处理组件类型的VNode中的el的值，这在diff算法中获取anchor时会用到
                 * 这里的el值其实就是组件对应的subTree的el值
                 */
                instance.vNode.el = subTree.el
                instance.updated.forEach(fn => fn())
            }
            else {
                instance.beforeMount.forEach(fn => fn())
                /**
                 * 这里是挂载组件对应的虚拟dom，而mountComponent你可以看做处理组件（例如组件创建等），而真正渲染组件的内容，还是通过patch
                 * 此时subTree理论上是一个type为dom的虚拟节点（也可能是一个新组件，但是不重要）
                 */
                patch(null, subTree, container, anchor)
                instance.vNode.el = subTree.el
                instance.mounted.forEach(fn => fn())
                instance.isMounted = true
            }
            instance._subTree = subTree


        }, {
            scheduler,
        })

    }

    /**
     * 检测两个组件的props是否变化
     * 有一点就是，对于一个组件来说，新、旧组件的props定义是一样的，所以，它返回的props对象都拥有同样的key（应该是成立的）
     */
    function hasPropsChanged(oldProps: Record<string, any>, newProps: Record<string, any>): boolean {

        const newPropsKeys = Object.keys(newProps)

        /**
         * props长度不相等
         */
        if (newPropsKeys.length !== Object.keys(oldProps).length) {
            return true
        }

        for (let key of newPropsKeys) {
            if (oldProps[key] !== newProps[key]) {
                return true
            }
        }
        return false

    }

    /**
     * 给组件类型打补丁，即更新两个同类型的组件
     * 注意子组件的属性处理，它和dom不一样
     */
    function patchComponent(oldVNode: VNode, newVNode: VNode) {
        /**
         * 复用组件实例
         */
        const instance = newVNode.componentInstance = oldVNode.componentInstance!
        /**
         * 同时，更新组件实例上的vNode为最新的
         */
        instance.vNode = newVNode
        /**
         * TODO：这里更新节点，但是存在的问题是，由于更新组件是异步的（基于props的更新组件render渲染函数触发副作用重新执行）所以，这里的旧节点的el不一定是正确的
         * 理论上组件的更新需要同步，这样就可以保证el是正确的并正确设置，从而在diff算法中获取锚点时才是正确的
         * 由于目前设计上是异步的，所以只能先在这里更新了。
         */
        newVNode.el = oldVNode.el
        const { props: PropsOptions } = newVNode
        const newVNodeProps = newVNode.props || {}

        const rawProps = toRaw(instance.props)


        /**
         * 对比新节点的props和旧节点的props
         * 注意，目前来说props对象本身是一个响应式数据，且子组件的渲染函数如果使用了props属性
         * 那么这里直接更新子组件实例中的props中的属性值，就会触发子组件的渲染函数的执行（其实更好的是直接调用子组件的update方法，这样就是同步的了）
         * 除非你想要不依赖这个进行更新子组件，即子组件没有使用props也依然重新渲染子组件。
         * 注意：触发更新后，这里的更新在父组件的Effect中，此时等同于父组件访问了子组件那个props对象的属性，从而父组件的Effect会收集对props对象属性的依赖
         * 最好的方式是父组件直接关闭其响应式依赖的收集
         */
        if (hasPropsChanged(oldVNode.props || {}, newVNodeProps)) {
            const [newProps, attrs] = resolveProps(PropsOptions, newVNodeProps)
            // 更新attrs
            instance.attrs = attrs
            // 更新组件实例的props对象
            for (let key in newProps) {
                instance.props[key] = newProps[key]
            }
            // 删除不存在的属性（这里使用了原始的rawProps进行遍历，所以父组件不会收集props的依赖）
            for (const key in rawProps) {
                if (!(key in newProps)) {
                    delete instance.props[key]
                }
            }

        }
        // 组件属性没有变化，说明不需要更新组件



    }

    /**
     * 卸载节点
     * TODO：存在一点问题，卸载虚拟dom时，没有递归看是否存在组件和处理其可能存在的指令生命周期。
     */
    function unMount(vNode: VNode) {
        if (vNode) {
            /**
             * 处理片段类型的卸载
             */
            if (vNode.type === Fragment) {
                (vNode.children as Array<VNode>)?.forEach((vNode) => {
                    unMount(vNode)
                })
            }
            else if (typeof vNode.type === 'object') {
                unMountComponent(vNode)
            }
            else {
                unMountElement(vNode)
            }
        }
    }

    /**
     * 基于新旧虚拟dom，进行比对和更新
     * 同时支持初次渲染和更新渲染。当oldVNode为空时，表示初次渲染
     * 他也会进行挂载
     * 组件挂载和dom节点挂载实现不一样
     * 组件的打补丁和节点的打补丁也不一样
     * anchor表示插入时的锚点，即插入到anchor元素之前，如果anchor为空，则插入到最后。且anchor仅会在元素初次创建时才会使用，更新时不会使用该值
     */
    function patch(oldVNode: VNode | null, newVNode: VNode, container: Container, anchor?: any) {
        // 如果类型不一致，则直接卸载旧的。或者两个节点的type一致，但是key不相同
        if (oldVNode && oldVNode.type !== newVNode.type || (oldVNode && oldVNode.key !== newVNode.key)) {
            unMount(oldVNode)
            oldVNode = null
        }


        // 新节点类型
        const type = newVNode.type

        /**
         * 如果新节点是字符串，则说明是dom节点
         */
        if (typeof type === 'string') {
            if (!oldVNode) {
                mountElement(newVNode, container, anchor)
            }
            else {
                patchElement(oldVNode, newVNode)
            }
        }
        else if (type === Text) {
            // 如果是文本symbol
            if (!oldVNode) {
                const el = newVNode.el = elementAPI.createTextElement(newVNode.children as string)
                elementAPI.insert(el, container, anchor)
            }
            else {
                newVNode.el = oldVNode.el
                elementAPI.setTextElement(newVNode.el, newVNode.children as string)
            }
        }
        else if (type === Comment) {
            // 注释节点
            if (!oldVNode) {
                const el = newVNode.el = elementAPI.createCommentElement(newVNode.children as string)
                elementAPI.insert(el, container, anchor)
            }
            else {
                newVNode.el = oldVNode.el
                elementAPI.setCommentElement(newVNode, newVNode.children as string)
            }
        }
        else if (type === Fragment) {
            /**
             * TODO：这里处理的不完善
             * 例如Fragment中vNode的el属性是什么？这个比较重要，因为后续的diff算法中，可能会用到el属性来获取锚点
             */
            if (!oldVNode) {
                // 直接渲染子节点即可
                (newVNode.children as Array<any>).forEach(childVNode => {
                    patch(null, childVNode as VNode, container, anchor)
                })
            }
            else {
                /**
                 * 如果存在，则直接更新子节点即可
                 * TODO：这里可能存在问题，即片段类型本身作为for循环中的节点时，整个片段需要作为一个整体定位在container父节点的位置上。
                 */
                patchChildren(oldVNode, newVNode, container)
            }

        }
        else if (typeof type === 'object' && (type as Component).__isTeleport) {
            // 如果是一个Teleport
            ;(type as Component).process?.(oldVNode, newVNode, container, anchor, {
                patch,
                patchChildren,
                elementAPI,
                move(vNode: VNode, to: any, anchor?: any) {
                    /**
                     * 根据类型处理移动（目前仅支持组件和普通dom节点）
                     */
                    elementAPI.insert(vNode.el, to, anchor)
                },
            })
        }
        else if (typeof type === 'object') {
            // 说明是组件

            if (!oldVNode) {
                /**
                 * 如果是一个已经被keepAlive缓存的组件则不需要真正挂载
                 */
                if (newVNode.keptAlive) {
                    // 已经缓存
                    newVNode.keepAliveInstance?._activate?.(newVNode, container, anchor)
                }
                else {
                    mountComponent(newVNode, container, anchor)
                }

            }
            else {
                patchComponent(oldVNode, newVNode)
            }
        }


    }




    /**
     * 浏览器的dom渲染
     * 注意，其中vNode中的类型都是归一化的（例如children和文本节点等）
     */
    function render(vNode: VNode | null, container: Container) {
        const _vNode = Reflect.get(render, '_vNode')
        if (vNode) {
            patch(_vNode, vNode, container)
        } else {
            if (_vNode) {
                // 卸载
                unMount(_vNode)
            }
        }
        Reflect.set(render, '_vNode', vNode)
    }


    return {
        render,
    }
}




// ------------------分割线------------------

/**
 * 判断是否需要设置dom的Properties
 * 对于仅读的属性和不存在dom上的属性，返回false
 */
function shouldSetAsProps(el: any, key: string): boolean {
    if (key === 'form' && el.tagName === 'INPUT') return false
    // 兜底，例如class，其实在dom中叫做className，故这里会返回false，从而使用setAttribute进行设置
    // 不过由于class的性能本身使用el.className 的性能最优，所以还是会特殊处理
    return key in el
}

const elementEventRE = /^on/

/**
 * 处理事件相关的属性
 */
function patchEventProps(el: any, key: string, nextValue?: (Function | [Function])) {

    /**
     * el的_vei表示invokers，用来存储事件处理函数
     */
    let invokers: Record<string, Function> = el._vei
    if (!invokers) {
        invokers = el._vei = {} as Record<string, Function>;
    }
    const eventName = key.slice(2).toLowerCase()
    let invoker = invokers[eventName]



    /**
     * 如果有value事件处理函数，且没有绑定过，则添加事件监听
     */
    if (nextValue) {
        if (!invoker) {
            invoker = invokers[eventName] = function (this: any, event: Event) {
                const value: Function | Function[] = Reflect.get(invoker!, 'value')
                /**
                 * 如果事件触发的时间比事件绑定的时间晚，则跳过执行，解决由于dom更新后导致新绑定的冒泡事件被触发的问题
                 */
                if (event.timeStamp < Reflect.get(invoker!, 'attached')) {
                    return
                }
                if (Array.isArray(value)) {
                    value.forEach(fn => {
                        fn.call(this, event)
                    })
                }
                else {
                    value.call(this, event)
                }
            }
            el.addEventListener(eventName, invoker)
            // 存储事件绑定的时间戳
            Reflect.set(invoker, 'attached', performance.now())
            Reflect.set(invoker, 'value', nextValue)
        }
        else {
            Reflect.set(invoker, 'value', nextValue)

        }
    }
    else {
        if (invoker) {
            el.removeEventListener(eventName, invoker)
            Reflect.deleteProperty(invokers, eventName)
        }

    }


}

const domElementAPI: ElementAPI = {
    createTextElement(data: string): any {
        return document.createTextNode(data)
    },
    createCommentElement(data: string) {
        return document.createComment(data)
    },
    setTextElement(el: any, text: string): void {
        el.nodeValue = text
    },
    setCommentElement(el: any, text: string) {
        el.textContent = text
    },
    createElement(type: string): any {
        return document.createElement(type)
    },
    insert(el: any, parent: any, anchor?: any): void {
        parent.insertBefore(el, anchor || null)
    },
    remove(el: any): void {
        el?.remove()
    },
    setElementTextContent(el: any, text: string): void {
        el.textContent = text
    },
    querySelector(selectors: string) {
        return document.querySelector(selectors)
    },
    /**
     * 需要处理属性设置的复杂性
     * 设置属性可能用到dom的Properties，即dom.xxx或者dom.setAttribute
     */
    patchProps(el: any, key: string, value: any): void {

        if (elementEventRE.test(key)) {
            patchEventProps(el, key, value)
            return
        }

        // input value特殊处理
        if (key === 'value' && el.tagName === 'INPUT') {
            el.setAttribute(key, value)
            el[key] = value
            return
        }

        if (key === 'class') {
            el['className'] = value
            return
        }

        if (shouldSetAsProps(el, key)) {
            const type = typeof el[key]
            /**
             * 处理布尔值的特殊情况
             * 1. 如果是布尔值属性，则设置为true
             * 2. 如果传入空字符串，也设置为true
             */
            if (type === 'boolean' && value === '') {
                el[key] = true
            }
            else {
                el[key] = value
            }
        }
        else {
            el.setAttribute(key, value)
        }
    }

}

/**
 * 实现自定义的elementAPI
 */
export const renderer = createRenderer({
    elementAPI: domElementAPI,
})

/**
 * 数组随机排序，返回新数组（不修改原数组）
 * @param {Array} arr - 要排序的原数组
 * @returns {Array} 随机排序后的新数组
 */
function shuffleArray(arr: any[]) {
    // 1. 浅拷贝原数组，避免修改原数组（关键：返回新数组的核心）
    const newArr = [...arr]; // 或 Array.from(arr)，效果一致

    // 2. 实现 Fisher-Yates 洗牌算法
    for (let i = newArr.length - 1; i > 0; i--) {
        // 生成 0 到 i（包含）之间的随机索引
        const randomIndex = Math.floor(Math.random() * (i + 1));

        // 交换当前索引和随机索引的元素
        [newArr[i], newArr[randomIndex]] = [newArr[randomIndex], newArr[i]];
    }

    // 3. 返回新数组
    return newArr;
}

/**
 * 归一化class的值
 * 支持字符串、对象和数组等多种格式
 * 这里暂时不实现
 */
function normalizeClass(classValue: any) {
    return classValue
}

// /**
//  * 最长递增子序列算法实现（动态规划）
//  * 返回最大的递增子序列的数组
//  * 耗时也不短，或者使用贪心 + 二分，来使复杂度变成O(NlogN)而不是O(N * N)
//  */
// function lengthOfLIS(nums: number[]): number[] {
//
//     if (nums.length === 0) return []
//
//     let maxStr: string = ''
//     let maxLength: number = 0
//
//     /**
//      * dp数组含义：以nums[i]结尾的最长递增子序列为dp[i]
//      */
//     const dpStr: string[] = []
//     const dpLength: number[] = []
//     for (let i = 0; i < nums.length; i++) {
//         dpLength[i] = 1
//         dpStr[i] = `${nums[i]}`
//         const value = nums[i]!
//         for (let j = 0; j < i; j++) {
//             if (value > nums[j]!) {
//                 if (dpLength[j]! + 1 > dpLength[i]!) {
//                     dpLength[i] = dpLength[j]! + 1
//                     dpStr[i] = dpStr[j]! + `-${value}`
//                 }
//             }
//         }
//         if (dpLength[i]! > maxLength) {
//             maxLength = dpLength[i]!
//             maxStr = dpStr[i]!
//         }
//     }
//     return maxStr.split('-').map(v => Number(v))
// };

/**
 * 最长递增子序列算法实现（贪心 + 二分）
 * 返回最大的递增子序列的数组：使用了前驱元素的索引数组（动态规划，也需要使用前驱索引，避免存大数组）
 * 耗时也不短，或者使用贪心 + 二分，来使复杂度变成O(NlogN)而不是O(N * N)
 * 返回索引
 */
function lis(nums: number[]): number[] {

    if (nums.length === 0) return []


    /**
     * 它表示 d[i] ，表示长度为 i 的最长上升子序列的末尾元素的最小值。从1开始记录
     * d是单调递增的
     */
    const d = [nums[0]!]
    /**
     * 记录d数组中元素在nums中的索引位置
     */
    const dIndex = [0]
    /**
     * 记录目前最长上升子序列的长度
     */
    let len = 1

    /**
     * 前驱索引数组，表示第i个元素在LIS列表中的前驱元素的索引
     * 如果没有前驱索引，则为-1
     */
    const result: number[] = [-1]

    for (let i = 1; i < nums.length; i++) {
        const num = nums[i]!

        /**
         * 处理-1的特殊值，用于diff算法
         */
        if (num === -1) {
            continue
        }


        // 大于其d数组的最后一个元素，说明可以和该位置的子序列组成更长的子序列，直接添加到结果数组末尾
        if (num > d[d.length - 1]!) {
            d.push(num)
            /**
             * 添加LIS长度的元素时，其前驱索引即为dIndex最后一个元素
             */
            result[i] = dIndex[dIndex.length - 1]!
            dIndex.push(i)
            len++
        }
        else {
            // 使用二分查找，找到第一个大于等于num的元素位置 例如d为 1 2 4 6 num = 3 则找到4的位置
            // [10,9,2,5,4,7,101,18, 3, 4, 5, 6, 7]
            // 2 4 7 18
            // 2 3 7 18
            // -1 -1 -1 2 2
            // [18,55,66,2,3,54]
            // -1 0 1
            let l = 0
            let r = d.length - 1
            let loc = r
            while (r >= l) {
                const mid = Math.floor((r + l) / 2)
                if (d[mid]! < num) {
                    l = mid + 1
                }
                else {
                    loc = mid
                    r = mid - 1
                }
            }
            d[loc] = num
            /**
             * 替换元素时，其前驱索引为dIndex[loc - 1]
             * 这里的核心原理和为LIS添加一个新的元素是一样的，都是找到上一个LIS的最后一个元素，只不过这里所谓的最后一个元素是指被替换前的元素
             */
            result[i] = dIndex[loc - 1] ?? -1

            dIndex[loc] = i

        }

    }

    const lisArr: number[] = []

    let k = dIndex[dIndex.length - 1]!
    /**
     * 回溯前驱索引，构建最长递增子序列数组
     */
    while (k !== -1) {
        lisArr.unshift(k)
        k = result[k]!
    }

    return lisArr

}

// /**
//  * 验证最长递增子序列算法
//  */
// // const data = [18,55,66,2,3,54]
// const data = [10,9,2,5,4,7,101,18, 3, 4, 5, 6, 7]
// // const data = [1,2,3,4,5,6,7,8,9,10,11]
// const r = lengthOfLIS(data)
// console.log(data)
// console.log(r)


/**
 * 内置组件keepAlive实现
 * 仅针对组件进行缓存，如果keepAlive的子节点是dom则不缓存
 * 嵌套的KeepAlive处理
 */
const KeepAlive: Component = {
    name: 'KeepAlive',
    __isKeepAlive: true,
    props: {
        include: RegExp ,
        exclude: RegExp,
    },
    setup(props, { slots }) {
        /**
         * 缓存组件的虚拟节点
         * 组件虚拟节点中就有组件实例
         * 其中，在缓存的整个过程中，组件仅仅会被创建一次，其对应实际的dom创建也只会被创建一次，后续仅会在真实页面和storageContainer中进行移动而已
         */
        const cache = new Map<string, VNode>()

        const instance = getCurrentInstance()!

        const { move, createElement } = instance.keepAliveCtx!

        // 创建隐藏容器，用来缓存组件对应的dom节点。
        const storageContainer = createElement('div')

        instance._activate = function (vNode, container, anchor) {
            move(vNode, container, anchor)
        }
        instance._deActivate = function (vNode) {
            move(vNode, storageContainer)
        }

        onUnMounted(() => {
            // TODO：卸载时，清空缓存
        })

        return function render() {

            const { include, exclude } = props as {
                include?: RegExp,
                exclude?: RegExp,
            }

            // 获取keepAlive的内容，目前仅支持单根节点插槽
            let rawVNode: VNode = slots.default()


            if (typeof rawVNode.type !== 'object') {
                // 非组件，直接渲染，也不需要缓存
                return rawVNode
            }

            /**
             * 如果不匹配include规则，则不缓存
             * 或者匹配exclude规则，也不缓存
             * 如果同时存在include和exclude，则必须同时满足include且不满足exclude才缓存
             * 即如果不匹配include或者匹配exclude则不缓存
             */
            let isCache = true
            const component = rawVNode.type as Component
            const componentName = component.name
            const key = rawVNode.key ? `${component.name}-${rawVNode.key}` : component.name!
            if (include && exclude) {
                isCache = include.test(componentName) && !exclude.test(componentName)
            }
            else if (include) {
                isCache = include.test(componentName)
            }
            else if (exclude) {
                isCache = !exclude.test(componentName)
            }


            if (!isCache) {
                // TODO：如果之前缓存了，则需要从缓存中清理删除
                return rawVNode
            }


            const cacheVNode = cache.get(key)

            if (cacheVNode) {
                /**
                 * 同步el和组件实例
                 */
                rawVNode.componentInstance = cacheVNode.componentInstance
                rawVNode.el = rawVNode.componentInstance?._subTree?.el
                rawVNode.componentInstance!.vNode = rawVNode

                // 标记为已经缓存的节点，避免重复挂载（这里指避免重复创建组件实例等处理）
                // 只有被卸载一次并重新需要激活时，其keptAlive才为true，此时storageContainer中才有对应的dom
                rawVNode.keptAlive = true
            }
            else {
                // 这里说明是第一次创建，仍然需要挂载
                cache.set(key, rawVNode)
            }

            rawVNode.shouldKeepAlive = true
            rawVNode.keepAliveInstance = instance

            return rawVNode


        }
    }
}


/**
 * 内置组件Teleport的实现
 */

const Teleport: Component = {
    name: 'Teleport',
    __isTeleport: true,
    props: {
        to: String,
        disabled: Boolean,
    },

    /**
     * 自行处理Teleport的挂载和卸载之类的逻辑
     */
    process(oldVNode, newVNode, container, anchor, internals) {
        const  { props, children } = newVNode
        const { patch, elementAPI, patchChildren, move } = internals!
        const to = elementAPI.querySelector(props!.to)
        if (!oldVNode) {
            // 挂载
            if (Array.isArray(children)) {
                children.forEach((v: VNode) => {
                    patch(null, v, props!.disabled ? container : to, anchor)
                })
            }
        }
        else {
            const oldVNodeTo = elementAPI.querySelector(oldVNode.props!.to)
            // 更新，第三个参数可以根据disabled来确定是否是to还是container
            patchChildren(oldVNode, newVNode, to)
            if (oldVNodeTo !== to || props!.disabled !== oldVNode.props!.disabled) {
                // 说明需要移动，从新的to变成旧的to，或者从禁用变成启用，或者同时变更了
                if (Array.isArray(children)) {
                    children.forEach((v: VNode) => {
                        move(v, props!.disabled ? container : to)
                    })
                }
            }

        }
    },
}

/**
 * 封装帧动画的下一帧执行函数
 */
function nextFrame(fn: Function) {
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            fn()
        })
    })
}

/**
 * 内置组件Transition的实现
 * TODO：模式的连点时序问题，仍然处理不了
 */
const Transition: Component = {
    name: 'Transition',
    props: {
        name: String,
        // 显式指定动画时长
        duration: Number,
        // 模式，支持out-in，其用来解决多个元素之间切换时的动画执行，out-in表示先执行节点离开动画，完成后再执行进入动画
        mode: String
    },
    setup(props, { slots }) {

        /**
         * 是否正在进行动画
         */
        let isTransitioning = false
        let cancelTransition: null | (() => void)
        let timer: any

        const hasMode = props.mode === 'out-in'

        /**
         * 用来标记下一个执行函数，通常在mode模式下使用，由上一个被移除的dom完成过渡动画后再调用
         * TODO：这里的render中的逻辑可以优化，完全基于nextRun作为运行队列就好了，现在的nextRun判断有点一点冗余和难以理解。
         */
        let nextRun: (() => void) | null
        /**
         * 标记动画节点的下一个函数是否正在执行中
         */
        let isNextRunning = false

        return function render() {
            const rawVNode: VNode = slots.default()
            const transitionName = `${props.name || 'v'}-`

            /**
             * 处理注释节点的过渡问题
             * 注释节点不处理过渡
             */
            if (rawVNode.type !== Comment) {
                rawVNode.transition = {
                    beforeEnter(el) {
                        // 添加过渡动画类
                        el.classList.add(transitionName + 'enter-from')
                        el.classList.add(transitionName + 'enter-active')
                    },
                    enter(el, performInsert) {
                        console.log('enter执行')

                        const run = function () {
                            console.log('enter执行-run')
                            performInsert()
                            // 在下一帧添加过渡动画类
                            if (isTransitioning) {
                                cancelTransition?.()
                                clearTimeout(timer)
                            }
                            isTransitioning = true
                            /**
                             * 双重requestAnimationFrame，确保在下一帧执行
                             */
                            nextFrame(() => {
                                el.classList.add(transitionName + 'enter-to')
                                el.classList.remove(transitionName + 'enter-from')
                                // 动画开始了

                                let abortController = new AbortController()
                                cancelTransition = () => {
                                    console.log('enter执行-cancelTransition')
                                    abortController.abort()
                                    el.classList.remove(transitionName + 'enter-to')
                                    el.classList.remove(transitionName + 'enter-active')
                                    isTransitioning = false
                                    if (isNextRunning) {
                                        isNextRunning = false
                                    }
                                }
                                // 监听过渡动画结束事件
                                if (props.duration !== undefined) {
                                    timer = setTimeout(() => {
                                        // 清理过渡动画类
                                        el.classList.remove(transitionName + 'enter-to')
                                        el.classList.remove(transitionName + 'enter-active')
                                        isTransitioning = false
                                        if (isNextRunning) {
                                            isNextRunning = false
                                        }
                                        if (hasMode && nextRun) {
                                            nextRun?.()
                                            isNextRunning = true
                                            nextRun = null
                                        }
                                    }, props.duration)
                                }
                                else {
                                    el.addEventListener('transitionend', () => {
                                        console.log('enter执行-transitionend')
                                        // 清理过渡动画类
                                        el.classList.remove(transitionName + 'enter-to')
                                        el.classList.remove(transitionName + 'enter-active')
                                        isTransitioning = false
                                        if (isNextRunning) {
                                            isNextRunning = false
                                        }
                                        if (hasMode && nextRun) {
                                            nextRun?.()
                                            isNextRunning = true
                                            nextRun = null
                                        }
                                    }, { once: true, signal: abortController.signal })
                                }

                            })
                        }

                        /**
                         * 处理在mode中时，快速切换的问题
                         */
                        if (hasMode && isTransitioning) {
                            /**
                             * 这个情况下，nextRun存在，说明处于节点正在进入状态，且后续该节点还有一个移除的动画
                             * 那直接将其取消，然后执行移除动画，把新节点的动画作为下一个节点即可
                             */
                            if (nextRun) {
                                console.log('enter执行-nextRun')
                                cancelTransition?.()
                                clearTimeout(timer)
                                nextRun()
                                isNextRunning = true
                                nextRun = run
                                return
                            }
                            else if (isNextRunning) {
                                console.log('enter执行-isNextRunning')
                                /**
                                 * 这个情况说明上一个节点的移除动画正在执行，此时触发新节点的移入，那么将其加入到下一个执行函数中即可
                                 */
                                nextRun = run
                                return
                            }

                        }

                        if (hasMode && isTransitioning) {
                            console.log('enter执行-nextRun分支')
                            nextRun = run
                        }
                        else {
                            console.log('enter执行-run分支')
                            run()
                        }



                    },
                    leave(el, performRemove) {

                        console.log('leave执行')

                        const run = function () {
                            console.log('leave执行-run')
                            if (isTransitioning) {
                                cancelTransition?.()
                                clearTimeout(timer)
                            }
                            isTransitioning = true
                            // 添加过渡动画类
                            el.classList.add(transitionName + 'leave-from')
                            el.classList.add(transitionName + 'leave-active')

                            // 强制 reflow，使得初始状态生效（好像还真有必要，他貌似处理了一些边界问题，vue3中也添加了这个）
                            document.body.offsetHeight

                            // 在下一帧添加过渡动画类
                            nextFrame(() => {
                                el.classList.add(transitionName + 'leave-to')
                                el.classList.remove(transitionName + 'leave-from')

                                let abortController = new AbortController()
                                cancelTransition = () => {
                                    console.log('leave执行-cancelTransition')
                                    abortController.abort()
                                    // 清理过渡动画类
                                    el.classList.remove(transitionName + 'leave-to')
                                    el.classList.remove(transitionName + 'leave-active')
                                    // 执行元素移除操作
                                    performRemove()
                                    isTransitioning = false
                                    if (isNextRunning) {
                                        isNextRunning = false
                                    }
                                }

                                // 监听过渡动画结束事件
                                if (props.duration !== undefined) {
                                    timer = setTimeout(() => {
                                        // 清理过渡动画类
                                        el.classList.remove(transitionName + 'leave-to')
                                        el.classList.remove(transitionName + 'leave-active')
                                        // 执行元素移除操作
                                        performRemove()
                                        isTransitioning = false
                                        if (isNextRunning) {
                                            isNextRunning = false
                                        }
                                        if (hasMode && nextRun) {
                                            nextRun?.()
                                            isNextRunning = true
                                            nextRun = null
                                        }
                                    }, props.duration)
                                }
                                else {
                                    el.addEventListener('transitionend', () => {
                                        console.log('leave执行-transitionend')
                                        // 清理过渡动画类
                                        el.classList.remove(transitionName + 'leave-to')
                                        el.classList.remove(transitionName + 'leave-active')
                                        // 执行元素移除操作
                                        performRemove()
                                        isTransitioning = false
                                        if (isNextRunning) {
                                            isNextRunning = false
                                        }
                                        if (hasMode && nextRun) {
                                            nextRun?.()
                                            isNextRunning = true
                                            nextRun = null
                                        }
                                    }, { once: true, signal: abortController.signal })
                                }


                            })
                        }

                        /**
                         * 处理在mode中时，快速切换的问题
                         */
                        if (hasMode && isTransitioning) {
                            /**
                             * 这个情况下，nextRun存在，说明处于离开状态，新节点还未插入，就要被删除了。这时候直接取消正在离开的节点动画即可。不需要执行后续的离开动画
                             */
                            if (nextRun) {
                                console.log('leave执行-nextRun')
                                cancelTransition?.()
                                clearTimeout(timer)
                                nextRun = null
                                return
                            }
                            else if (isNextRunning) {
                                console.log('leave执行-isNextRunning')
                                /**
                                 * 这个情况说明上一个新节点的进入动画正在执行，而此时又触发了离开动画，则直接取消正在进行的动画并开始移除动画（或者直接移除）
                                 */
                                cancelTransition?.()
                                clearTimeout(timer)
                                nextRun = null
                                isNextRunning = false
                                // performRemove()
                                run()
                                return
                            }

                        }

                        if (hasMode && isTransitioning) {
                            console.log('leave执行-nextRun分支')
                            nextRun = run
                        }
                        else {
                            console.log('leave执行-run分支')
                            run()
                        }



                    },
                }
            }



            return rawVNode
        }
    }

}

// --------------分割--------------



// --------------分割--------------
/**
 * Teleport验证
 */
const Item: Component = {
    name: 'Item',
    props: {
        id: String,
        name: String
    },
    setup(props) {

        const context = computed(() => {
            return `id：${props.id}，name：${props.name}`
        })

        return function () {
            return {
                type: 'div',
                props: {
                    'data-id': props.id,
                },
                children: [
                    { type: 'div', children: `item-组件：${context.value}` },
                ],
            }
        }
    },

}

/**
 * 封装可复用的动画组件
 */
const MyTransitionComponent: Component = {
    name: 'MyTransitionComponent',
    props: {
        // 显式指定动画时长
        duration: Number,
    },
    setup(props, { slots }) {
        return function render() {
            return {
                type: Transition,
                props: {
                    name: 'bottom',
                    duration: props.duration,
                },
                children: {
                    default() {
                        return slots.default()
                    }
                },
            }
        }
    },
}

const MyComponent: Component = {
    name: 'MyComponent',
    setup() {
        const list = ref([
            { id: 'A', name: 'item-A'},
            { id: 'B', name: 'item-B'},
            { id: 'C', name: 'item-C'},
        ])
        const index = ref(1)
        const showList = ref(true)
        const showList2 = ref(true)
        const showData = ref(true)

        const showAItem = ref(false)

        return {
            list,
            index,
            showList,
            showList2,
            showData,
            showAItem,
        }
    },
    render: function (this: any) {
        // 返回虚拟dom节点
        return {
            type: 'div',
            // 使用normalizeClass包装class的值，进行归一化
            props: { class: normalizeClass('test-1') },
            children: [
                {
                    type: 'div',
                    children: [
                        {
                            type: 'div',
                            children: '--------------------我是MyComponent组件--------------------',
                        },
                        {
                            type: 'button',
                            children: `添加list`,
                            props: {
                                onClick: () => {
                                    const id = this.index++
                                    this.list.push({
                                        id, name: `item-${id}`
                                    })
                                },
                            }
                        },
                        {
                            type: 'button',
                            children: `切换list显示(支持快速切换）`,
                            props: {
                                onClick: () => {
                                    this.showList = !this.showList
                                },
                            }
                        },

                        { type: 'div', children: '-------分割：测试v-if的问题（普通dom） ---------' },
                        {
                            type: 'div',
                            children: [
                                this.showList ? {
                                    type: 'div',
                                    children: '显示了showList'
                                } : { type: Comment, children: 'v-if注释节点'}
                            ]
                        },
                        { type: 'div', children: '-------分割：Transition测试---------' },
                        {
                            type: Transition,
                            children: {
                                default: () => {
                                    return this.showList ? {
                                        type: 'div',
                                        isLoop: true,
                                        children: [
                                            ...this.list.map((data: any) => {
                                                return {
                                                    type: Item,
                                                    key: data.id,
                                                    props: {
                                                        id: data!.id,
                                                        name: data!.name,
                                                    },
                                                }
                                            })
                                        ]
                                    } : {
                                        type: Comment,
                                        children: 'v-if注释节点'
                                    }
                                },
                            },
                        },
                        { type: 'div', children: '-------分割：使用自定义动画组件MyTransitionComponent（隐藏有0.5s延迟）---------' },
                        {
                            type: 'button',
                            children: `切换list显示(支持快速切换）`,
                            props: {
                                onClick: () => {
                                    this.showList2 = !this.showList2
                                },
                            }
                        },
                        {
                            type: MyTransitionComponent,
                            children: {
                                default: () => {
                                    return this.showList2 ? {
                                        type: 'div',
                                        isLoop: true,
                                        children: [
                                            ...this.list.map((data: any) => {
                                                return {
                                                    type: Item,
                                                    key: 'list-2-' + data.id,
                                                    props: {
                                                        id: data!.id,
                                                        name: data!.name,
                                                    },
                                                }
                                            })
                                        ]
                                    } : {
                                        type: Comment,
                                        children: 'v-if注释节点'
                                    }
                                },
                            },
                        },
                        { type: 'div', children: '-------分割：子元素内的嵌套动画---------' },
                        {
                            type: 'button',
                            children: `切换showData显示(支持快速切换）`,
                            props: {
                                onClick: () => {
                                    this.showData = !this.showData
                                },
                            }
                        },
                        {
                            type: MyTransitionComponent,
                            props: {
                                // 整体是1s的动画
                                duration: 1000,
                            },
                            children: {
                                default: () => {
                                    return this.showData ? {
                                        type: 'div',
                                        children: [
                                            {
                                                type: 'div',
                                                props: { class: 'outer-element' },
                                                children: [
                                                    {
                                                        type: 'div',
                                                        props: { class: 'inner-element' },
                                                        children: '我是内层元素'
                                                    }
                                                ]
                                            },
                                        ]
                                    } : {
                                        type: Comment,
                                        children: 'v-if注释节点'
                                    }
                                },
                            },
                        },
                        { type: 'div', children: '-------分割：组件间的动画切换---------' },
                        {
                            type: 'button',
                            children: `切换显示的组件`,
                            props: {
                                onClick: () => {
                                    this.showAItem = !this.showAItem
                                    console.log('最终显示的为', this.showAItem ? 'A' : 'B');
                                },
                            }
                        },
                        {
                            type: Transition,
                            props: {
                                mode: 'out-in',
                            },
                            children: {
                                default: () => {
                                    return this.showAItem ? {
                                        type: Item,
                                        key: 'A',
                                        props: {
                                            id: 'A',
                                            name: 'item-A',
                                        }
                                    } : {
                                        type: Item,
                                        key: 'B',
                                        props: {
                                            id: 'B',
                                            name: 'item-B',
                                        }
                                    }
                                },
                            },
                        },
                    ]
                }
            ]
        }
    }
}

const App: Component = {
    name: 'App',
    render(this: any) {
        return {
            type: 'div',
            // 使用normalizeClass包装class的值，进行归一化
            children: [
                {
                    type: 'div',
                    children: '--------------------分割线--------------------',
                },
                {
                    // 此时，这里等同于嵌套的Effect，组件的MyComponent会存在一个effect，而App组件也会存在一个effect
                    type: MyComponent,
                }
            ]
        }
    },
}

export function init() {
    const container = document.getElementById('renderer-1')
    renderer.render({
        type: App,
    }, container)
}


