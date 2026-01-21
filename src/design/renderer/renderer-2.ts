/**
 * 渲染器实现：简单diff算法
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
                if (newVNode.isLoop) {
                    diffSimple(oldVNode.children, newVNode.children, container)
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


// // --------------分割--------------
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
