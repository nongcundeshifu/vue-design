

// const obj = {
//     id: 1,
//     user: {
//         name: '123',
//         age: 13,
//     }
// }
//
// const objProxy = new Proxy(obj, {
//     get(target, key) {
//         console.log(`Getting property ${String(key)}`);
//         return target[key as keyof typeof target];
//     }
// })
//
// console.log('objProxy', objProxy)
//
// console.log('objProxy.id', objProxy.id)
// console.log('objProxy.user', objProxy.user)

// -------分割 line-------

// const obj = {
//     title: 'obj',
// }
//
// const parent = {
//     id: 1,
//     get name() {
//         console.log('this is', this)
//         console.log('this === obj', this === obj)
//         return 'name-' + this.id;
//     }
// }
//
// Object.setPrototypeOf(obj, parent)
//
// console.log('obj name is', obj.name)
// // 等价于如下代码
// console.log('parent is', Reflect.get(obj, 'name', obj))

// -------分割 line-------

const obj = {
    title: 'obj',
}

const parent = {
    id: 1,
    get name() {
        console.log('this is', this) // 其值为代理对象，即objProxy对象
        console.log('this === obj', this === obj) // false
        return 'name-' + this.id;
    }
}

Object.setPrototypeOf(obj, parent)

const objProxy = new Proxy(obj, {
    get(target, key, receiver) {
        // 该钩子会被触发2次，一次是获取name属性，且原型parent中会调用id，所以会触发objProxy.id，获取id属性，符合普通对象访问时的预期，this被指向了实际的属性访问者
        return Reflect.get(target, key, receiver);
    }
})

console.log('objProxy name is', objProxy.name)
