const path = require('path');
const fs = require("fs")
const readline = require('readline');
const appGallery = document.getElementById("app")
 var num = -1
 const LIMITER_IMGS = 20
function M(d) {
    addEventListener('scroll', function() {
 var arregloDeArreglos = []

        if ((window.innerHeight + window.scrollY) >= appGallery.offsetHeight) {
        var sup = ""
        //console.log(appGallery.children.length, d)
        num++
        for(var i = 0; i < d.length; i += LIMITER_IMGS) {
            let pedazo = d.slice(i, i + LIMITER_IMGS);
            arregloDeArreglos.push(pedazo);
        }
        
        arregloDeArreglos[num].forEach(v => {
            sup += v
        })
        appGallery.innerHTML += sup
    }
    })
}

window.addEventListener("DOMContentLoaded", () => {
  
   appGallery.onclick = function(elem) {
    let extractURL =  elem.target.src.split("///")
   //let end = extractURL[1].lastIndexOf("/")
   // let extractnameURL = extractURL[1].split('/')
    
    //let nameExtractURL = extractnameURL[extractnameURL.length-1]
   // let createotherpartURL =  extractURL[1].slice(0, end+1)
   //let otherform = extractnameURL.indexOf(".")
    let modifyURL = decodeURI(extractURL[1])
//console.log(extractURL[1], decodeURIComponent(extractURL[1]), createotherpartURL, nameExtractURL, modifyURL[1])
 //const urldepent = (decodeURI()) 
    const getInfoImage = Object.freeze(JSON.parse(getFileData(modifyURL)))
   	 //console.log(getInfoImage, modifyURL[1])
      let loc = getInfoImage["location"][0]
      let name = loc.split("/")
      let FormatedName = name[name.length - 1]
      console.log(FormatedName)
   	 modal.style.display = "block";
    let contenidoModal = document.getElementById("contenidoModal")
    contenidoModal.innerHTML = `<img src="${elem.target.src}" width="500" height="300" /> <div id="infoFile" class="styleinfFile"><span>Info File:</span><span>Nombre: ${FormatedName}</span><span>Tamaño: ${getInfoImage.size}</span><span>Tipo: ${getInfoImage["mimeType"]}</span><span>Location: ${loc}</span></div>`
   }

   // Hace referencia al elemento <span> que tiene la X que cierra la ventana
var spanCloseModalBox = document.getElementsByClassName("cerrar")[0]

// Si el usuario hace click en la x, la ventana se cierra
spanCloseModalBox.addEventListener("click", () => {
    modal.style.display = "none";
})

window.ServiceWorkerRegistration = function() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./w.js')
            .then(function(registration) {
                console.log('Service Worker registrado con éxito:', registration)
            })
            .catch(function(error) {
                console.log('Error al registrar el Service Worker:', error)
            })
    }
}
})

function readAllFiles(path, arrayOfFiles = []){
	const files = fs.readdirSync(path)
	files.forEach(file => {
		//var newFile = filterIMG(file)
		//var isvalidFile = isValidType(file)
		//console.log(file)
		//const stat = fs.statSync(`${path}/${file}`)
		const stat = fs.statSync(`${path}/${file}`)
		//const isvalidFile = isValidType(stat)
		if(stat.isDirectory()){
//var isvalidFile = filterIMG(arrayOfFiles)
			readAllFiles(`${path}/${file}`, arrayOfFiles)
		}else{
			//console.log(arrayOfFiles)
			//const isvalidFile = isValidType(`${path}/${file}`)
			arrayOfFiles.push(`${path}/${file}`)
		}
	})
	return filterIMG(arrayOfFiles)
}

function mimeTyper(filePath) {
  switch(path.extname(filePath)) {
    case '.jpg': return 'image/jpg'; break;
    case '.jpeg': return 'image/jpeg'; break;
    case '.png': return 'image/png'; break;
    case '.gif': return 'image/gif'; break;
    case '.svg': return 'image/svg'; break;
    case '.ico': return 'image/ico'; break;
    case '.webp': return 'image/webp'; break;

  }
}

function filterIMG(obj) {
    let expRegular = /\.(png|jpg|gif|jpeg|ico|svg|webp)$/
    let filterR = obj.filter(e => expRegular.test(e))
    return filterR
}

function getFileData(filePath) {

    if (fs.existsSync(filePath)) {

         // convert it to humanly readable format.
         var stats = fs.statSync(filePath),                
             size = stats["size"],
             i = 0;
             if (String(size)==='0') {
                 return "Empty File";
             }
             i = Math.floor( Math.log(size) / Math.log(1024) );
         return JSON.stringify({
          'size': (size / Math.pow(1024, i) ).toFixed(2) * 1 + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i],
          'mDate' : stats["mtime"],
          'mimeType': mimeTyper(filePath),
          'location': filePath.split('\\')
        })
     } else {
         return "File Not Found";
     }
}

function createListData(x) {
	var imgs = readAllFiles(x)

	//var arrimgs = Array.from(imgs)

	//var data = ''

	//imgs.forEach(imgs => {
     // data += imgs + "|x|"
	//})
	//console.log(data)
	var list = './list.json'
    fs.writeFile(list, JSON.stringify(imgs), (error) => {
  if (error) {
    console.log('An error has occurred ', error);
    return;
  }
  console.log('Data written successfully to disk');
  return
})
}

	function fileExists(file, cb) {
  fs.stat(file, (err, stats) => {
    if (err) {
      if (err.code === 'ENOENT') {
        return cb(null, false) // el archivo no existe
      } else { // en caso de otro error
        return cb(err)
      }
    }
    // devolvemos el resultado de `isFile`.
    return cb(null, stats.isFile())
  })
}


function readDta() {
	var reader = readline.createInterface({
    input: fs.createReadStream('list.json')
	})

	reader.on('line', function(line) {
     var dataJSON = JSON.parse(line)
     var imgHTML = []
     

    dataJSON.forEach((links, cant) => {
    	let img = document.createElement("img")
    	
    	if(cant > 26) {
        //num = true
        //more_imgs += links
        
        imgHTML.push(`<img loading="lazy" src="${links}" width="200" height="100" alt="img_${cant}" />`)
    } else {
    	img.src = links
        img.width = 200
        img.height = 100
        img.alt = "img_" + cant
        appGallery.appendChild(img)
    }
    })
     M(imgHTML)
 })
}

function printData() {
	var dataTemplate = '';

	var reader = readline.createInterface({
    input: fs.createReadStream('list.json')
	})

	reader.on('line', function(line) {
     var dataJSON = JSON.parse(line)

     //console.log(dataJSON)

     dataJSON.forEach((dat, num) => {
     	dataTemplate += `<img id="img_${num}" loading="lazy" src="${dat}" width="150" height="100" />`
     })
     appGallery.innerHTML = dataTemplate
   })
}

var modal = document.getElementById("ventanaModal");

fileExists("F:/programselectrons/gallery/list.json", (err, exists) => {
  if(err) {
    // manejar otro tipo de error
  }
  if(exists) {
  	console.log("me ves?")
    //printData()
    readDta()
  } else {
    console.log("something wrong")
    createListData("F:/gallery/imgs/")
  }
})