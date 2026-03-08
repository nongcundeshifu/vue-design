import {Comment, Fragment, Text} from "./renderer-9.ts";

export function h(type: any, props?: any, children?: any[] | string, directives?: any[]) {


    let p = props
    let c = children
    let d = directives

    if (Array.isArray(p) || typeof p === 'string') {
        // 没有属性，第二个参数是children
        d = c as any[]
        c = p
        p = undefined
    }
    // 有属性
    if (Object.prototype.toString.call(props) !== '[object Object]') {
        // 没有属性，则children就是props
        children = props
    }

    return {
        type,
        props: p,
        children: c,
        directives: d,
    }

}

export function _toDisplayString(data: any) {
    return data + ''
}

export function _createCommentVNode(data: string) {
    return {
        type: Comment,
        children: data,
    }
}

export function _createTextVNode(data: string) {
    return {
        type: Text,
        children: data,
    }
}

export function _renderList(list: any[], renderItem: (item: any, index: number) => any) {
    return {
        type: Fragment,
        isLoop: true,
        children: list.map(renderItem),
    }
}
