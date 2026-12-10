'use strict'
// now use global use the vars and initialized

let CreateDBx, x, customerObjectStore, claveX

class CRUDindexedDB {
    constructor() {
        this.dbName = [];
        if (!window.indexedDB) {
            alert("Su navegador no soporta una versión estable de indexedDB. Tal y como las características no serán validas")
            return
        }
    }

    static openDB(name, ver) {
        if (typeof ver === 'number') return window.indexedDB.open(name, ver)
        else return window.indexedDB.open(name)
    }

    static destroyDB(db) {
        return window.indexedDB.deleteDatabase(db)
    }

    // crea las tablas

    static createObjectStoreV(succ, nameAttr, objStore, createMoreIndex, objImp) {
        const OBJSTORE = succ.createObjectStore(nameAttr, objStore)
        if (createMoreIndex) {
            objImp.forEach((val, len) => {
                const name1 = val.opt1
                const name2 = val.opt2
                const objBase = val.objbase
                OBJSTORE.createIndex(name1, name2, objBase)
            })
        }
    }

    // more static methods or propeties with objectStoreNames, setVersion(), indexNames, 

    static deleteObjectStore() {

    }

    Success(e, f) {
        e.onsuccess = f
    }

    Error(e, f) {
        e.onerror = f
    }

    // crea la base de datos al igual que openDB pero este no lo uses ya la usa la clase

    createDB(name, ver, callback) {
        //console.log(ofType(ver), ofType(name))
        if (typeof name === 'undefined') {
            throw new ReferenceError('required 1 argument at present 0')
        } else if (typeof name !== 'string' || typeof ver !== 'number') {
            throw new TypeError('the first argument not is the type String or the second argument not is the type Number')
        } else {
            this.dbName.push(name)
            CreateDBx = CRUDindexedDB.openDB(this.dbName[0], ver)
            CreateDBx.onupgradeneeded = function(e) {
                callback(e.target.result)
            }
        }
    }

    insertData(nameTable, objDATA, callback) {
        const tTran = 'readwrite'
        CreateDBx = CRUDindexedDB.openDB(this.dbName[0])

        this.Success(CreateDBx, function() {
            x = this.result || this.target.result
            console.log(x, objDATA)
            customerObjectStore = x.transaction([nameTable], tTran).objectStore(nameTable)
            let add = customerObjectStore.add(objDATA)
            add.onsuccess = function(a) {
                callback(objDATA)
            }
        })
    }

    updateData(nameTable, dataUpdate, callback) {
        CreateDBx = CRUDindexedDB.openDB(this.dbName[0])

        this.Success(CreateDBx, function() {
            x = this.result || this.target.result
            customerObjectStore = x.transaction([nameTable], 'readwrite').objectStore(nameTable)
            claveX = customerObjectStore.get(dataUpdate.id)
            customerObjectStore.put(dataUpdate)
            claveX.onsuccess = function(u) {
                callback(u.target.result)
            }
        })
    }

    deleteDATA(nameTable, clave, callback) {
        CreateDBx = CRUDindexedDB.openDB(this.dbName[0])

        this.Success(CreateDBx, function() {
            x = this.result || this.target.result
            customerObjectStore = x.transaction([nameTable], 'readwrite').objectStore(nameTable)

            claveX = customerObjectStore.get(clave)
            customerObjectStore.delete(clave)
            claveX.onsuccess = function(d) {
                callback(d.target.result)
            }
        })
    }

    readDATA(typeConsul, nameTable, clave, callback, confCursor) {
        CreateDBx = CRUDindexedDB.openDB(this.dbName[0])

        if (typeConsul === 'cursor') {
            this.Success(CreateDBx, function() {
                x = this.result || this.target.result
                customerObjectStore = x.transaction([nameTable]).objectStore(nameTable)

                const cursorconf = (typeof confCursor !== 'undefined') ? confCursor : null

                customerObjectStore.openCursor(cursorconf).onsuccess = function(r) {
                    callback(r.target.result)
                }
            })
        }
        if (typeConsul === 'single') {
            this.Success(CreateDBx, function() {
                x = this.result || this.target.result
                customerObjectStore = x.transaction([nameTable]).objectStore(nameTable)
                claveX = customerObjectStore.get(clave)
                claveX.onsuccess = function(r) {
                    callback(r.target.result)
                }
            })
        }
    }
}