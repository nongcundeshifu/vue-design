/**
 * 渲染器实现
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
    insert: (el: any, parent: any) => void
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
    function mountElement(vNode: VNode, container: Container) {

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
        elementAPI.insert(el, container)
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
            elementAPI.setElementTextContent(container, newVNode.children)
        }
        else if (Array.isArray(newVNode.children)) {
            // 新子节点是数组且旧子节点也是数组，涉及到核心的diff算法
            if (Array.isArray(oldVNode.children)) {
                // 先实现假的，全部清空后再添加新的
                oldVNode.children.forEach(childVNode => {
                    unMountElement(childVNode)
                })
                newVNode.children.forEach(childVNode => {
                    patch(null, childVNode, container)
                })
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
    function patch(oldVNode: VNode | null, newVNode: VNode, container: Container) {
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
                mountElement(newVNode, container)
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
    insert(el: any, parent: any): void {
        parent.appendChild(el)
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
 * 归一化class的值
 * 支持字符串、对象和数组等多种格式
 * 这里暂时不实现
 */
function normalizeClass(classValue: any) {
    return classValue
}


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


/**
 * 渲染更新验证
 */
export function init() {

    const name = ref('name-1')
    const switchDiv = ref(false)
    const list = ref<Array<string>>([
        '列表项1',
        '列表项2',
        '列表项3',
    ])

    function render() {

        return {
            type: 'div',
            // 使用normalizeClass包装class的值，进行归一化
            props: { class: normalizeClass('test-1') },
            children: [
                { type: 'h3', children: `name value is ${name.value}`},
                { type: Text, children: '我是文本节点' },
                {
                    type: 'button',
                    children: '点我更新name',
                    props: {
                        onClick: () => {
                            console.log('更新name')
                            name.value = 'name-update'
                        },
                    }
                },
                {
                    type: 'div',
                    children: '--------------------分割线--------------------',
                },
                {
                    type: 'div',
                    children: [
                        {
                            type: Text,
                            children: '测试切换下面div文本的节点从文本节点变为dom',
                        },
                        {
                            type: 'button',
                            children: '点我切换下面div文本内容',
                            props: {
                                onClick: () => {
                                    console.log('切换下面div文本内容(switchDiv)')
                                    switchDiv.value = !switchDiv.value
                                },
                            }
                        },
                        {
                            type: 'div',
                            children: switchDiv.value ? '我是切换后的文本内容' : [
                                {
                                    type: 'p',
                                    children: '我是切换后的p子节点',
                                },
                                {
                                    type: 'button',
                                    children: '我是切换后的button子节点',
                                }
                            ]
                        }
                    ]
                },
                {
                    type: 'div',
                    children: '--------------------分割线--------------------',
                },
                {
                    type: 'div',
                    children: [
                        { type: 'div', children: '测试Fragment'},
                        {
                            type: 'button',
                            children: '为list添加数据',
                            props: {
                                onClick: () => {
                                    console.log('为list添加数据')
                                    list.value.push(`我是新增列表项${list.value.length + 1}`)
                                }
                            }
                        },
                        {
                            type: 'ul',
                            children: [
                                {
                                    type: Fragment,
                                    children: list.value.map(v => {
                                        return {
                                            type: 'li',
                                            children: v,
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



