'use strict'

var timeX = Number(0)

function $(x,tag,tcAtrr) {
  //console.log(tcAtrr)
	  const e = (tag.nodeType === 1) ? tag : document
    // CL(tag.nodeType === 1)
    // intentar que elem sepa ue es un elemento el que se pasa en el argumento tag
   if(x === 1) return e.querySelector(tcAtrr)
   else if(x === 2) return e.querySelectorAll(tcAtrr)
   else throw ReferenceError('el primer argumeto solo puede ser un numero: 1: para usar querySelcetor o 2: para usar querySelectorAll ')
}

function ofType(obj) {
return ({}).toString.call(obj).replace(/^\[.+?\s(\w+)\]$/,"$1").toLowerCase();
}

function is_visible(contentElem, ...statusV) {
  if(arguments.length > 0) {
   contentElem.classList.remove(statusV[0])
   contentElem.classList.add(statusV[1])
  }
}

function popupBuble(e) {

}

function showMessage(elemM, msg, typeColor = "#000", typeColorLetter = "#fff", colorBord, timer = false) {
let time = 1000


//elem.setAttribute("class", ".alert")
//elem.setProperty("--color", typeColor)
//elem.setProperty("--colorLetter", typeColorLetter)

// create the element style
const elem2 = `<div id="msgBuble" style="background: ${typeColor}; color: ${typeColorLetter}; max-width: 100vw; height: 20px; max-height: 100%; margin: 0 auto; border: 1px groove ${colorBord}; border-radius: 20px; z-index: 99999; text-align: center; position: absolute; top: 50%; margin-top: -25px; left: 50%; margin-left: -100px; padding: 1px 10px; box-shadow: 0px 1px 1pc green;">${msg}</div>`
const elem = document.createElement("div")
elem.innerText = msg
elem.setAttribute("style", `background: ${typeColor}; color: ${typeColorLetter}; max-width: 100vw; height: 20px; max-height: 100%; margin: 0 auto; border: 1px groove ${colorBord}; border-radius: 20px; z-index: 99999; text-align: center; position: absolute; top: 50%; margin-top: -25px; left: 50%; margin-left: -100px; padding: 1px 10px; box-shadow: 0px 1px 1pc green;`)
elemM.insertAdjacentHTML("afterbegin", elem2)
if(timer) {
  var TimerX = setInterval(() => {
    //const ID = elem.id
    //console.log(ID)
    if(document.body.contains(elemM.children[0])) {

      // create animation func to before to erase the element with the method remove
      timeX++
      if(timeX === 6) {
        elemM.children[0].setAttribute("class", "animate-faded")
    } else if(timeX === 7) {
      document.querySelector('.' + "animate-faded").remove();
      clearInterval(TimerX)
      timeX = 0
      }
    }
    //if (dorh) elemDis.removeAttribute('disabled');
    //else elemDis.removeAttribute('hidden');
  }, time)
}


  /* othe form with jquery
  //cssClass, message, append, itemSelect, dorh, elemDis
        //console.log(elem);
        if (dorh) elemDis.setAttribute('disabled', true);
        else elemDis.setAttribute('hidden', true);
        const ElementCreate = document.createElement('div');
        ElementCreate.className = `alert alert-${cssClass} mt-2`;
        ElementCreate.appendChild(document.createTextNode(message));
        // Show in The DOM
       
        // Insert Message in the UI
        if (append) document.body.insertBefore(ElementCreate, itemSelect);
        else itemSelect.appendChild(ElementCreate)
        
        //elemDis.setAttribute('disabled', true);
        // Remove the Message after 5 seconds
        setTimeout(function () {
            document.querySelector('.alert').remove();
           if (dorh) elemDis.removeAttribute('disabled');
            else elemDis.removeAttribute('hidden');
        }, 5000);
        */
}

function CL(...data) {
	//throw SyntaxError('bb', '1212', 14)
	data.forEach((val, len, arr) => {
      return console.log(data[len], `of type: ${ofType(data[len])}`)
	})
}

function http({url: url, type: type, send: send}) {
return new Promise(function(resolve, reject){
//create request object
const request = new XMLHttpRequest();
//callback to call when readyState changes
request.onreadystatechange = function(){
//check status when operation is completed
if(request.readyState == 4){
//if GET request is resolved with code 200, resolve promise
if(request.status === 200){
resolve(request.response);
}
//otherwise, reject promise
else{
reject(new Error(request.statusText));
}
}
};
//callback to call when error is received: reject promise
request.onerror = function(){
reject(new Error(this.statusText));
};
//initialize as GET request and set url
request.open(type, url);
//send http get request
request.send(send);
});
}

function $Ajax(...dat) {
let [type, url, assync, data, callback, w] = dat

// transform to upperCase or lowerCase to params
console.log(type)
const typer = type.toUpperCase()
//const uri = url.toLowerCase()

const resp = new XMLHttpRequest()

resp.open(typer, url, assync)
if(typer == 'POST') {
  resp.setRequestHeader('Content-type', 'application/x-www-form-urlencoded')
resp.send(data)
} else {
  //console.log("entro aqui")
  resp.send()
}

resp.onreadystatechange = function() {
  if(this.status === 200 && this.readyState === 4) {
   callback(this.responseText, this)
  }
}
}

function addEvent(r, et, callback, buble = false) {
if(r === null || r == undefined) {
  throw new TypeError('The firts element is the type: ' + r + ' and not is one element in the DOM')
} else {
if(r === '' || r=== 'window') return addEventListener(et, callback, buble)
else return r.addEventListener(et, callback, buble)
}
}

function numsAlearorios(min, max, cantidad) {
 let numeros = []

 if(min>max || cantidad>max-min) return false
  while(numeros.length < cantidad) {
    const num = Math.floor((Math.random() * (max - min)) + min)
    if(numeros.indexOf(num)==-1) numeros.push(num)
  }
return numeros
}

var css = {}

const setter = r => {
  let dat = r
}

const getter = () => {
  return r
}

const callbackc = (dat, funct) => {
  return funct(dat)
}

const LIMITER_LS = 2000

function dividirArr(Arr) {
  if(Array.isArray(Arr)) {

    arregloDeArreglos = []; // Aquí almacenamos los nuevos arreglos
    //console.log("Arreglo original: ", arregloOriginal);
    const LONGITUD_PEDAZOS =  2; // Partir en arreglo de 3
    for (let i = 0; i < Arr.length; i += LONGITUD_PEDAZOS) {
      let pedazo = Arr.slice(i, i + LONGITUD_PEDAZOS);
      arregloDeArreglos.push(pedazo);
    }
    console.log("Arreglo de arreglos: ", arregloDeArreglos);
  }
}

function createDivLS(d) {
  if(Array.isArray(d)) {
    //var cuantasVeces = ''
   //for(let i = 0; d.length < LIMITER_LS; i++) {
    //localStorage.setItem("gallery_" + i, dividirArr(d))
   //}
   var arregloDeArreglos = []
   var num = 0
   //const LONGITUD_PEDAZOS =  ; // Partir en arreglo de 3
    for (let i = 0; i < d.length; i += LIMITER_LS) {
      let pedazo = d.slice(i, i + LIMITER_LS);
      arregloDeArreglos.push(pedazo);
      console.log(num, pedazo)
      //localStorage.setItem("gallery_" + num, JSON.stringify(pedazo))
      num++
    }




    /*
    const request = window.indexedDB.open("gallery", 1)
     var db = ''
    request.onupgradeneeded = (event) => {
      db = event.target.result;
      const objectStore = db.createObjectStore("data", {keyPath: "key"});
      objectStore.createIndex("value", "value");
    };
    request.onsuccess = (event) => {
      db = event.target.result;
      const dataTransaction = db.transaction(['data'], 'readwrite');
      dataTransaction.objectStore('data').get('input').onsuccess = (event) => {
        indexDBValue.value = (event.target.result && event.target.result.value) || '';
      };
    };

    const transaction = db.transaction(['data'], 'readwrite');
const objectStore = transaction.objectStore('data');
request = objectStore.get('input');
request.onsuccess = () => {
  objectStore.add({key: 'input', value: indexDBValue.value});
};
*/
    //localStorage.setItem("gallery_" + num, arregloDeArreglos)
    console.log(arregloDeArreglos[0], arregloDeArreglos[2], num)
    
   console.log("sd", arregloDeArreglos)
  }
}

function filterIMG(obj) {
    let expRegular = /\.(png|jpg|gif|jpeg|ico|svg|webp)$/
    let filterR = obj.filter(e => expRegular.test(e))
    return filterR
}