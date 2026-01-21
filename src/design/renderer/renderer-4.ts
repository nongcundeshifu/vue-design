/**
 * 渲染器实现：快速diff算法
 */

import {ref, watchEffect} from "../responsiveObjects/responsive-object-6"

/**
 * 子节点类型
 */
type Children = string | VNode[]

type VNode = {
    type: string | symbol | object
    props?: Record<string, any>
    children?: Children
    el?: any
    key?: any
    isLoop?: boolean
}
type Container = any

// 文本节点标识
const Text = Symbol("Text")
// 注释节点
// const Comment = Symbol("Comment")
// 片段类型的节点，其children必须是VNode数组
const Fragment = Symbol("Fragment")

type ElementAPI = {
    createElement: (type: string) => any
    createTextElement: (data: string) => any
    // 设置文本节点的文本
    setTextElement(el: any, text: string): void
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
        // 挂载到容器上
        elementAPI.insert(el, container, anchor)
    }

    /**
     * 卸载元素（dom类型）
     */
    function unMountElement(vNode: VNode) {
        if (vNode) {
            /**
             * 处理片段类型的卸载
             */
            if (vNode.type === Fragment) {
                (vNode.children as Array<VNode>)?.forEach((vNode) => {
                    unMountElement(vNode)
                })
            }
            else {
                const { el } = vNode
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
                // 长度一致，一一对应去更新子节点
                patch(oldVNodeChildren[i]!, newVNodeChildren[i]!, container)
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
                unMountElement(oldVNodeChildren[j]!)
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
                unMountElement(oldVNode)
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
                    unMountElement(vNode)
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
                unMountElement(oldVNodeChildren[i]!)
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
                    unMountElement(oldVNode)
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
     * 给dom类型的子节点打补丁，支持字符串、数组和空三种情况
     */
    function patchChildrenElement(oldVNode: VNode, newVNode: VNode, container: Container) {

        // 新节点是字符串
        if (typeof newVNode.children === 'string') {
            if (Array.isArray(oldVNode.children)) {
                // 逐个卸载
                oldVNode.children.forEach(childVNode => {
                    unMountElement(childVNode)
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
                    unMountElement(childVNode)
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
        patchChildrenElement(oldVNode, newVNode, el)
    }

    /**
     * 基于新旧虚拟dom，进行比对和更新
     * 同时支持初次渲染和更新渲染。当oldVNode为空时，表示初次渲染
     * 他也会进行挂载
     * 组件挂载和dom节点挂载实现不一样
     * 组件的打补丁和节点的打补丁也不一样
     */
    function patch(oldVNode: VNode | null, newVNode: VNode, container: Container, anchor?: any) {
        // 如果类型不一致，则直接卸载旧的
        if (oldVNode && oldVNode.type !== newVNode.type) {
            unMountElement(oldVNode)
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
                elementAPI.insert(el, container)
            }
            else {
                newVNode.el = oldVNode.el
                elementAPI.setTextElement(newVNode, newVNode.children as string)
            }
        }
        else if (type === Fragment) {
            // 说明是片段类型（片段类型本身不会渲染任何内容）
            if (!oldVNode) {
                // 直接渲染子节点即可
                (newVNode.children as Array<any>).forEach(childVNode => {
                    patch(null, childVNode as VNode, container)
                })
            }
            else {
                // 如果存在，则直接更新子节点即可
                patchChildrenElement(oldVNode, newVNode, container)
            }

        }
        else if (typeof type === 'object') {
            // 说明是组件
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
                unMountElement(_vNode)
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
    setTextElement(el: any, text: string): void {
        el.nodeValue = text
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
const renderer = createRenderer({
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

// --------------分割--------------
// /**
//  * 通用验证
//  */
// export function init() {
//
//     const inputText = ref('hello world')
//
//     function render() {
//
//         return {
//             type: 'div',
//             // 使用normalizeClass包装class的值，进行归一化
//             props: { class: normalizeClass('test-1') },
//             children: [
//                 { type: 'h3', children: '我是标题'},
//                 { type: 'div', children: '我是内容' },
//                 // input框，默认值为default value，且禁用
//                 { type: 'input', props: { type: 'text', value: `${inputText.value}`, disabled: true }, },
//             ]
//         } as VNode
//     }
//
//     const container = document.getElementById('renderer-1')
//
//
//     watchEffect(() => {
//         console.log('renderer执行')
//         renderer.render(render(), container)
//     })
//
//     // setTimeout(() => {
//         // console.log('更新inputText')
//         // inputText.value = 'hello vue3 renderer';
//     // }, 5000)
//
//     // setTimeout(() => {
//     //     console.log('卸载vNode')
//     //     renderer.render(null, container)
//     // }, 5000)
//
//
// }

// --------------分割--------------
// /**
//  * 事件验证
//  */
// export function init() {
//
//     const clearEvent = ref(false)
//
//     const buttonAEvent = ref(false)
//
//     function render() {
//
//         return {
//             type: 'div',
//             // 使用normalizeClass包装class的值，进行归一化
//             props: { class: normalizeClass('test-1') },
//             children: [
//                 { type: 'h3', children: '事件验证'},
//                 {
//                     type: 'button',
//                     children: '事件按钮',
//                     props: !clearEvent.value ? {
//                         onClick: () => { console.log('点击事件') },
//                         onMouseenter: () => { console.log('鼠标进入') },
//                     } : {}
//                 },
//                 {
//                     type: 'button',
//                     children: '多个事件按钮',
//                     props: !clearEvent.value ? {
//                         onClick: [
//                             () => { console.log('多个事件按钮-1') },
//                             () => { console.log('多个事件按钮-2') },
//                         ],
//                     } : {}
//                 },
//                 { type: 'h3', children: '事件冒泡验证'},
//                 {
//                     type: 'div',
//                     children: [
//                         {
//                            type: Text,
//                            children: '点击下面的按钮，查看控制台输出，验证事件冒泡机制（或者点我，触发div的事件）',
//                         },
//                         {
//                             type: 'button',
//                             children: '按钮B-点击为父div添加事件',
//                             props: !clearEvent.value ? {
//                                 onClick: [
//                                     () => {
//                                         console.log('设置buttonAEvent给按钮添加事件')
//                                         buttonAEvent.value = true
//                                     },
//                                 ],
//                             } : {}
//                         },
//                     ],
//                     props: buttonAEvent.value ? {
//                         onClick: () => { console.log('父div点击事件') },
//                     } : {}
//                 },
//
//             ]
//         } as VNode
//     }
//
//     const container = document.getElementById('renderer-1')
//
//
//     watchEffect(() => {
//         console.log('renderer执行')
//         renderer.render(render(), container)
//     })
//
//
// }

// --------------分割--------------
// /**
//  * 渲染更新验证
//  */
// export function init() {
//
//     const list = ref<Array<string>>([
//         '列表项1',
//         '列表项2',
//         '列表项3',
//     ])
//
//     function render() {
//
//         return {
//             type: 'div',
//             // 使用normalizeClass包装class的值，进行归一化
//             props: { class: normalizeClass('test-1') },
//             children: [
//                 {
//                     type: 'div',
//                     children: '--------------------分割线--------------------',
//                 },
//                 {
//                     type: 'div',
//                     children: [
//                         { type: 'div', children: '测试长度差异的列表更新' },
//                         {
//                             type: 'button',
//                             children: '为list添加数据',
//                             props: {
//                                 onClick: () => {
//                                     console.log('为list添加数据')
//                                     list.value.push(`我是新增列表项${list.value.length + 1}`)
//                                 }
//                             }
//                         },
//                         {
//                             type: 'button',
//                             children: '为list移除数据',
//                             props: {
//                                 onClick: () => {
//                                     console.log('为list移除数据')
//                                     list.value.pop()
//                                 }
//                             }
//                         },
//                         {
//                             type: 'ul',
//                             children: [
//                                 {
//                                     type: Fragment,
//                                     children: list.value.map(v => {
//                                         return {
//                                             type: 'li',
//                                             children: v,
//                                         }
//                                     })                                }
//                             ]
//                         }
//                     ]
//                 }
//             ]
//         } as VNode
//     }
//
//     const container = document.getElementById('renderer-1')
//
//
//     watchEffect(() => {
//         console.log('renderer执行')
//         renderer.render(render(), container)
//     })
//
//
// }

// --------------分割--------------

// /**
//  * 渲染列表的节点移动验证
//  */
// export function init() {
//
//     const list = ref<Array<{ data: string, key: string }>>([
//         {data: '列表项A', key: 'A'},
//         {data: '列表项B', key: 'B'},
//         {data: '列表项C', key: 'C'},
//     ])
//
//     function render() {
//
//         return {
//             type: 'div',
//             // 使用normalizeClass包装class的值，进行归一化
//             props: { class: normalizeClass('test-1') },
//             children: [
//                 {
//                     type: 'div',
//                     children: '--------------------分割线--------------------',
//                 },
//                 {
//                     type: 'div',
//                     children: [
//                         { type: 'div', children: '测试列表节点移动的更新' },
//                         {
//                             type: 'button',
//                             children: '为list随机顺序',
//                             props: {
//                                 onClick: () => {
//                                     console.log('为list随机顺序')
//                                     list.value = shuffleArray(list.value)
//                                     console.log('list.value', list.value.map(v => v.key).join('-'))
//                                 }
//                             }
//                         },
//                         {
//                             type: 'ul',
//                             children: [
//                                 {
//                                     type: Fragment,
//                                     isLoop: true,
//                                     children: list.value.map(v => {
//                                         return {
//                                             type: 'li',
//                                             key: v.key,
//                                             props: {
//                                                 'data-key': v.key,
//                                             },
//                                             children: v.data + '-' + v.key,
//                                         }
//                                     })                                }
//                             ]
//                         }
//                     ]
//                 }
//             ]
//         } as VNode
//     }
//
//     const container = document.getElementById('renderer-1')
//
//
//     watchEffect(() => {
//         console.log('renderer执行')
//         renderer.render(render(), container)
//     })
// }


// --------------分割--------------
// /**
//  * 新节点是列表新增（非最后新增）
//  */
// export function init() {
//
//     const list = ref<Array<{ data: string, key: string }>>([
//         {data: '列表项A', key: 'A'},
//         {data: '列表项B', key: 'B'},
//         {data: '列表项C', key: 'C'},
//     ])
//     let count = 0
//
//     function render() {
//
//         return {
//             type: 'div',
//             // 使用normalizeClass包装class的值，进行归一化
//             props: { class: normalizeClass('test-1') },
//             children: [
//                 {
//                     type: 'div',
//                     children: '--------------------分割线--------------------',
//                 },
//                 {
//                     type: 'div',
//                     children: [
//                         { type: 'div', children: '测试新节点是列表新增（非最后新增）' },
//                         {
//                             type: 'button',
//                             children: '在列表中间新增节点',
//                             props: {
//                                 onClick: () => {
//                                     count++
//                                     console.log('在列表中间新增节点(第一个节点之后）')
//                                     list.value = [
//                                         list.value[0]!,
//                                         {data: `列表项-新增-${count}`, key: `nwe${count}`},
//                                         ...list.value.slice(1),
//                                     ]
//                                     console.log('list.value', list.value.map(v => v.key).join('-'))
//                                 }
//                             }
//                         },
//                         {
//                             type: 'ul',
//                             children: [
//                                 {
//                                     type: Fragment,
//                                     isLoop: true,
//                                     children: list.value.map(v => {
//                                         return {
//                                             type: 'li',
//                                             key: v.key,
//                                             props: {
//                                                 'data-key': v.key,
//                                             },
//                                             children: v.data + '-' + v.key,
//                                         }
//                                     })                                }
//                             ]
//                         }
//                     ]
//                 }
//             ]
//         } as VNode
//     }
//
//     const container = document.getElementById('renderer-1')
//
//
//     watchEffect(() => {
//         console.log('renderer执行')
//         renderer.render(render(), container)
//     })
// }

// --------------分割--------------
/**
 * 移除不需要的旧节点
 */
export function init() {

    const list = ref<Array<{ data: string, key: string }>>([
        {data: '列表项A', key: 'A'},
        {data: '列表项B', key: 'B'},
        {data: '列表项C', key: 'C'},
        {data: '列表项D', key: 'D'},
        {data: '列表项E', key: 'E'},
        {data: '列表项F', key: 'F'},
    ])

    function render() {

        return {
            type: 'div',
            // 使用normalizeClass包装class的值，进行归一化
            props: { class: normalizeClass('test-1') },
            children: [
                {
                    type: 'div',
                    children: '--------------------分割线--------------------',
                },
                {
                    type: 'div',
                    children: [
                        { type: 'div', children: '测试移除不需要的旧节点' },
                        {
                            type: 'button',
                            children: '移除不需要的旧节点（排序后移除第一个）',
                            props: {
                                onClick: () => {
                                    console.log('移除不需要的旧节点（排序后移除第一个）')
                                    list.value = shuffleArray(list.value)
                                    console.log('移除了：', list.value[0]!.key)
                                    list.value = list.value.slice(1)
                                    console.log('list.value', list.value.map(v => v.key).join('-'))
                                }
                            }
                        },
                        {
                            type: 'button',
                            children: '固定移除E和固定顺序',
                            props: {
                                onClick: () => {
                                    console.log('固定移除E和固定顺序')
                                    list.value = [
                                        {data: '列表项B', key: 'B'},
                                        {data: '列表项F', key: 'F'},
                                        {data: '列表项C', key: 'C'},
                                        {data: '列表项A', key: 'A'},
                                        {data: '列表项D', key: 'D'},
                                    ]
                                    console.log('list.value', list.value.map(v => v.key).join('-'))
                                }
                            }
                        },
                        {
                            type: 'ul',
                            children: [
                                {
                                    type: Fragment,
                                    isLoop: true,
                                    children: list.value.map(v => {
                                        return {
                                            type: 'li',
                                            key: v.key,
                                            props: {
                                                'data-key': v.key,
                                            },
                                            children: v.data + '-' + v.key,
                                        }
                                    })                                }
                            ]
                        }
                    ]
                }
            ]
        } as VNode
    }

    const container = document.getElementById('renderer-1')


    watchEffect(() => {
        console.log('renderer执行')
        renderer.render(render(), container)
    })
}


