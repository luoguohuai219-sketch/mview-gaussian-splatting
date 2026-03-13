const SORTING_ALGORITHMS = [
    'count sort',
    'quick sort',
    'Array.sort'
]

let maxGaussianController = null
let bgColorController = null
let camController = {
    texts: {
        'default': 'When in calibration mode, you can click on 3 points in your scene to define the ground and orientate the camera accordingly.',
        'calibrating': 'Click on 3 points in your scene to define a plane.',
        'calibrated': 'Click on Apply to orientate the camera so that the defined plane is parallel to the ground.'
    }
}

// 存储当前文件的路径，用于保存背景色
let currentFilePath = null

// 存储当前资产的ID，用于云端同步（从全局变量获取，如果存在）
let currentAssetId = null
// 定期同步全局变量中的 assetId（如果存在）
setInterval(() => {
    if (typeof window !== 'undefined' && window.currentAssetId !== undefined && window.currentAssetId !== null) {
        currentAssetId = window.currentAssetId;
    }
}, 100);

// 辅助函数：获取JWT Token
function getToken() {
    try {
        return localStorage.getItem('auth_token') || null;
    } catch (error) {
        return null;
    }
}

// 保存背景色到 localStorage 和云端
async function saveBackgroundColor(filePath, color, assetId = null) {
    if (!filePath) return
    
    // 保存到 localStorage（作为降级方案）
    try {
        const storageKey = `ply_bg_color_${filePath}`
        localStorage.setItem(storageKey, color)
        console.log('Background color saved to localStorage:', color)
    } catch (error) {
        console.error('Failed to save background color to localStorage:', error)
    }
    
    // 如果提供了 assetId，同步到云端
    if (assetId) {
        try {
            const token = getToken();
            const headers = {
                'Content-Type': 'application/json'
            };
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            
            const response = await fetch(`/api/assets/${assetId}/view-settings`, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({
                    bgColor: color
                })
            });
            
            if (response.ok) {
                console.log('Background color saved to cloud:', color);
            } else {
                const errorText = await response.text();
                console.warn('Failed to save background color to cloud:', errorText);
            }
        } catch (error) {
            console.error('Failed to save background color to cloud:', error);
            // 云端保存失败不影响功能，只记录错误
        }
    }
}

// 从 localStorage 或云端读取背景色（优先使用云端数据）
async function loadBackgroundColor(filePath, assetId = null, cloudBgColor = null) {
    // 优先使用云端数据
    if (cloudBgColor) {
        // 同时更新 localStorage 以便离线使用
        try {
            const storageKey = `ply_bg_color_${filePath}`
            localStorage.setItem(storageKey, cloudBgColor)
        } catch (e) {
            console.warn('Failed to sync cloud bgColor to localStorage:', e)
        }
        return cloudBgColor
    }
    
    // 降级到 localStorage
    if (!filePath) return null
    try {
        const storageKey = `ply_bg_color_${filePath}`
        return localStorage.getItem(storageKey)
    } catch (error) {
        console.error('Failed to load background color:', error)
        return null
    }
}

// 保存视角到 localStorage 和云端
async function saveCameraView(filePath, cameraData, assetId = null) {
    if (!filePath || !cam) {
        console.error('saveCameraView: Missing filePath or camera', { filePath, cam: !!cam });
        return;
    }
    
    // 保存到 localStorage（作为降级方案）
    try {
        const storageKey = `ply_camera_view_${filePath}`
        localStorage.setItem(storageKey, JSON.stringify(cameraData))
        console.log('Camera view saved to localStorage:', { filePath, storageKey, cameraData });
    } catch (error) {
        console.error('Failed to save camera view to localStorage:', error);
        throw new Error('保存到本地存储失败：' + error.message);
    }
    
    // 如果提供了 assetId，同步到云端
    if (assetId) {
        try {
            console.log('Attempting to save camera view to cloud:', { assetId, cameraData });
            const token = getToken();
            const headers = {
                'Content-Type': 'application/json'
            };
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            
            const response = await fetch(`/api/assets/${assetId}/view-settings`, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({
                    cameraView: cameraData
                })
            });
            
            const responseText = await response.text();
            let responseData;
            try {
                responseData = JSON.parse(responseText);
            } catch (e) {
                responseData = { error: responseText };
            }
            
            if (response.ok) {
                console.log('Camera view saved to cloud successfully:', { assetId, cameraData });
            } else {
                console.error('Failed to save camera view to cloud:', { 
                    assetId, 
                    status: response.status, 
                    statusText: response.statusText,
                    error: responseData 
                });
                throw new Error(responseData.error || `服务器错误 (${response.status})`);
            }
        } catch (error) {
            console.error('Failed to save camera view to cloud:', error);
            // 如果云端保存失败，抛出错误以便上层处理
            throw error;
        }
    } else {
        console.warn('No assetId provided, skipping cloud save');
    }
}

// 从 localStorage 或云端读取视角（优先使用云端数据）
async function loadCameraView(filePath, assetId = null, cloudCameraView = null) {
    // 优先使用云端数据
    if (cloudCameraView) {
        // 同时更新 localStorage 以便离线使用
        try {
            const storageKey = `ply_camera_view_${filePath}`
            localStorage.setItem(storageKey, JSON.stringify(cloudCameraView))
        } catch (e) {
            console.warn('Failed to sync cloud cameraView to localStorage:', e)
        }
        return cloudCameraView
    }
    
    // 降级到 localStorage
    if (!filePath) return null
    try {
        const storageKey = `ply_camera_view_${filePath}`
        const data = localStorage.getItem(storageKey)
        if (data) {
            return JSON.parse(data)
        }
    } catch (error) {
        console.error('Failed to load camera view:', error)
    }
    return null
}

// 获取当前相机视角数据
function getCurrentCameraView() {
    if (!cam) return null
    return {
        target: [...cam.target],
        up: [...cam.up],
        theta: cam.theta,
        phi: cam.phi,
        radius: cam.radius,
        freeFly: cam.freeFly
    }
}

// 应用保存的视角
function applyCameraView(cameraData) {
    if (!cam || !cameraData) return false
    
    try {
        // 恢复相机参数
        cam.target = [...(cameraData.target || [0, 0, 0])]
        cam.up = [...(cameraData.up || [0, 1, 0])]
        cam.theta = cameraData.theta ?? -Math.PI/2
        cam.phi = cameraData.phi ?? Math.PI/2
        cam.radius = cameraData.radius ?? 3
        
        // 恢复场景旋转矩阵（需要从 camera.js 导入 rotateAlign，这里使用 Camera 类的方法）
        // rotateAlign 函数在 camera.js 中，我们需要确保它能被访问
        // 由于 rotateAlign 是全局函数，可以直接调用
        if (typeof rotateAlign === 'function') {
            cam.sceneRotationMatrix = rotateAlign(cam.up, [0, 1, 0])
        }
        
        // 恢复 freeFly 模式
        if (cameraData.freeFly !== undefined) {
            cam.freeFly = cameraData.freeFly
            settings.freeFly = cameraData.freeFly
        }
        
        // 更新相机并触发渲染
        cam.needsWorkerUpdate = true
        cam.update()
        requestRender()
        
        console.log('Camera view applied:', cameraData)
        return true
    } catch (error) {
        console.error('Failed to apply camera view:', error)
        return false
    }
}

// Init settings GUI panel
function initGUI() {
    const gui = new lil.GUI({title: 'Settings'})
    // 默认收缩 Settings 面板
    gui.close()

    // Main settings - 默认收起
    const mainFolder = gui.addFolder('Scene Settings').close()
    
    const sceneNames = ['None (Upload a .ply file)'].concat(
        Object.entries(defaultCameraParameters).map(([name, { size }]) => `${name} (${size})`)
    )
    settings.scene = 'None (Upload a .ply file)'
    const sceneController = mainFolder.add(settings, 'scene', sceneNames).name('Scene').listen()
       .onChange((scene) => {
           if (scene !== 'None (Upload a .ply file)') {
               loadScene({ scene })
           }
       })

    mainFolder.add(settings, 'renderResolution', 0.1, 1, 0.01).name('Preview Resolution')

    maxGaussianController = mainFolder.add(settings, 'maxGaussians', 1, settings.maxGaussians, 1).name('Max Gaussians')
       .onChange(() => {
            cam.needsWorkerUpdate = true
            cam.updateWorker()
        })

    mainFolder.add(settings, 'scalingModifier', 0.01, 1, 0.01).name('Scaling Modifier')
        .onChange(() => requestRender())

    // File upload handler
    mainFolder.add(settings, 'uploadFile').name('Upload .ply file')
    document.querySelector('#input').addEventListener('change', async e => {
        if (e.target.files.length === 0) return
        try {
            await loadScene({ file: e.target.files[0] })
        } catch (error) {
            document.querySelector('#loading-text').textContent = `An error occured when trying to read the file.`
            throw error
        }
    })

    // Other settings - 默认收起
    const otherFolder = gui.addFolder('Other Settings').close()

    otherFolder.add(settings, 'sortingAlgorithm', SORTING_ALGORITHMS).name('Sorting Algorithm')

    otherFolder.add(settings, 'sortTime').name('Sort Time').disable().listen()

    otherFolder.add(settings, 'speed', 0.01, 2, 0.01).name('Camera Speed')

    otherFolder.add(settings, 'fov', 30, 110, 1).name('FOV')
       .onChange(value => {
        cam.fov_y = value * Math.PI / 180
        requestRender()
    })

    otherFolder.add(settings, 'debugDepth').name('Show Depth Map')
       .onChange(() => requestRender())

    // Camera calibration folder - 默认收起
    addCameraCalibrationFolder(gui)

    // Camera controls folder - 默认收起
    addControlsFolder(gui)
    
    // 在设置面板顶部添加背景色和保存视角控件（默认显示）
    addBackgroundColorAndSaveView(gui)
    
    // Github panel - 已隐藏
    // addGithubLink(gui)
}

function addCameraCalibrationFolder(gui) {
    const folder = gui.addFolder('Camera Calibration').close()
    const p = document.createElement('p')
    p.className = 'controller'
    p.textContent = camController.texts['default']

    camController.p = p

    camController.resetCalibration = () => {
        cam.resetCalibration()
        camController.finish.disable()
        camController.start.name('Start Calibration')
        camController.start.updateDisplay()
        p.textContent = camController.texts['default']
    }

    camController.start = folder.add(settings, 'calibrateCamera').name('Start Calibration')
        .onChange(() => {
            if (cam.isCalibrating) {
                camController.resetCalibration()
                requestRender()
            }
            else {
                cam.isCalibrating = true
                camController.start.name('Abort Calibration')
                camController.start.updateDisplay()
                p.textContent = camController.texts['calibrating']
            }
        })

    camController.finish = folder.add(settings, 'finishCalibration').name('Apply changes').disable()
        .onChange(() => {
            cam.isCalibrating = false
            cam.finishCalibration()

            camController.finish.disable()
            camController.start.name('Calibrate Camera')
            camController.start.updateDisplay()
            camController.showGizmo.show()
            p.textContent = camController.texts['default']
        })

    camController.showGizmo = folder.add(settings, 'showGizmo').name('Show Plane').hide()
        .onChange(() => requestRender())

    // Camera calibration text info
    folder.children[0].domElement.parentNode.insertBefore(p, folder.children[0].domElement)
}

function addControlsFolder(gui) {
    const controlsFolder = gui.addFolder('Controls').close()
    const freeFlyController = controlsFolder.add(settings, 'freeFly').name('Free Flying').listen()
       .onChange(value => {
            if (cam) {
                cam.freeFly = value
                requestRender()
            }
        })
    // 确保初始状态正确
    if (cam) {
        cam.freeFly = settings.freeFly
        freeFlyController.updateDisplay()
    }

    // Free-fly text info
    const controlsHelp = document.createElement('div')
    controlsHelp.style.padding = '4px'
    controlsHelp.style.lineHeight = '1.2'
    controlsHelp.innerHTML = `
        <u>Freefly controls:</u><br>
        <span class='ctrl-key'>WASD, ZQSD</span>: forward/left/backward/right <br>
        <span class='ctrl-key'>Shift/Space</span>: move down/up <br>
        <br>
        <u>Orbit controls:</u><br>
        <span class='ctrl-key'>Left click + drag</span>: rotate around target <br>
        <span class='ctrl-key'>Mouse wheel</span>: zoom in/out
    `
    controlsFolder.domElement.lastChild.appendChild(controlsHelp)
}

function addCameraViewFolder(gui) {
    const viewFolder = gui.addFolder('Camera View').close()
    
    // 保存当前视角
    settings.saveCameraView = async () => {
        if (!currentFilePath) {
            alert('没有加载文件，无法保存视角')
            return
        }
        
        if (!cam) {
            alert('相机未初始化，无法保存视角')
            console.error('Camera not initialized');
            return
        }
        
        const cameraData = getCurrentCameraView()
        console.log('Current camera data:', cameraData);
        
        if (!cameraData) {
            alert('无法获取当前视角数据')
            console.error('Failed to get camera view data');
            return
        }
        
        // 获取最新的 assetId（可能从全局变量更新）
        const assetId = (typeof window !== 'undefined' && window.currentAssetId) || currentAssetId;
        console.log('Saving camera view with assetId:', assetId, 'filePath:', currentFilePath);
        
        if (!assetId) {
            console.warn('No assetId provided, will only save to localStorage');
            // 即使没有 assetId，也保存到 localStorage
            await saveCameraView(currentFilePath, cameraData, null);
            alert('视角已保存到本地存储！\n注意：未找到资产ID，未同步到云端。\n如果这是云端文件，请刷新页面后重试。')
            return
        }
        
        try {
            await saveCameraView(currentFilePath, cameraData, assetId)
            alert('视角已保存！下次打开此文件时将自动恢复。')
        } catch (error) {
            console.error('Failed to save camera view:', error);
            alert('保存视角失败：' + (error.message || '未知错误'))
        }
    }
    
    // 重置视角（删除保存的视角）
    settings.resetCameraView = () => {
        if (!currentFilePath) {
            alert('没有加载文件，无法重置视角')
            return
        }
        if (confirm('确定要删除保存的视角吗？下次打开将使用默认视角。')) {
            try {
                const storageKey = `ply_camera_view_${currentFilePath}`
                localStorage.removeItem(storageKey)
                alert('保存的视角已删除')
            } catch (error) {
                console.error('Failed to reset camera view:', error)
                alert('删除失败')
            }
        }
    }
    
    viewFolder.add(settings, 'saveCameraView').name('💾 Save View')
    
    viewFolder.add(settings, 'resetCameraView').name('🗑️ Reset View')
    
    // 说明文字
    const viewHelp = document.createElement('div')
    viewHelp.style.padding = '4px'
    viewHelp.style.lineHeight = '1.4'
    viewHelp.style.fontSize = '11px'
    viewHelp.style.color = '#aaa'
    viewHelp.innerHTML = `
        调整到理想的视角后，点击"Save View"保存。<br>
        下次打开此文件时将自动恢复视角。
    `
    viewFolder.domElement.lastChild.appendChild(viewHelp)
}

// 在设置面板顶部添加背景色和保存视角控件（默认显示）
function addBackgroundColorAndSaveView(gui) {
    // 背景色控件 - 直接添加到主面板，不放在文件夹中
    bgColorController = gui.addColor(settings, 'bgColor').name('Background Color')
       .onChange(async value => {
        document.body.style.backgroundColor = value
        requestRender()
        // 保存背景色到当前文件和云端
        if (currentFilePath) {
            // 获取最新的 assetId（可能从全局变量更新）
            const assetId = (typeof window !== 'undefined' && window.currentAssetId) || currentAssetId;
            await saveBackgroundColor(currentFilePath, value, assetId)
        }
    })
    
    // 保存当前视角
    settings.saveCameraView = async () => {
        if (!currentFilePath) {
            alert('没有加载文件，无法保存视角')
            return
        }
        
        if (!cam) {
            alert('相机未初始化，无法保存视角')
            console.error('Camera not initialized');
            return
        }
        
        const cameraData = getCurrentCameraView()
        console.log('Current camera data:', cameraData);
        
        if (!cameraData) {
            alert('无法获取当前视角数据')
            console.error('Failed to get camera view data');
            return
        }
        
        // 获取最新的 assetId（可能从全局变量更新）
        const assetId = (typeof window !== 'undefined' && window.currentAssetId) || currentAssetId;
        console.log('Saving camera view with assetId:', assetId, 'filePath:', currentFilePath);
        
        if (!assetId) {
            console.warn('No assetId provided, will only save to localStorage');
            // 即使没有 assetId，也保存到 localStorage
            await saveCameraView(currentFilePath, cameraData, null);
            alert('视角已保存到本地存储！\n注意：未找到资产ID，未同步到云端。\n如果这是云端文件，请刷新页面后重试。')
            return
        }
        
        try {
            await saveCameraView(currentFilePath, cameraData, assetId)
            alert('视角已保存！下次打开此文件时将自动恢复。')
        } catch (error) {
            console.error('Failed to save camera view:', error);
            alert('保存视角失败：' + (error.message || '未知错误'))
        }
    }
    
    // 保存视角按钮 - 直接添加到主面板
    gui.add(settings, 'saveCameraView').name('💾 Save View')
}

function addGithubLink(gui) {
    const githubLogo = `
    <div style="margin-right: 4px">
        <svg width="20" height="20" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <path d="M48.854 0C21.839 0 0 22 0 49.217c0 21.756 13.993 40.172 33.405 46.69 2.427.49 3.316-1.059 3.316-2.362 0-1.141-.08-5.052-.08-9.127-13.59 2.934-16.42-5.867-16.42-5.867-2.184-5.704-5.42-7.17-5.42-7.17-4.448-3.015.324-3.015.324-3.015 4.934.326 7.523 5.052 7.523 5.052 4.367 7.496 11.404 5.378 14.235 4.074.404-3.178 1.699-5.378 3.074-6.6-10.839-1.141-22.243-5.378-22.243-24.283 0-5.378 1.94-9.778 5.014-13.2-.485-1.222-2.184-6.275.486-13.038 0 0 4.125-1.304 13.426 5.052a46.97 46.97 0 0 1 12.214-1.63c4.125 0 8.33.571 12.213 1.63 9.302-6.356 13.427-5.052 13.427-5.052 2.67 6.763.97 11.816.485 13.038 3.155 3.422 5.015 7.822 5.015 13.2 0 18.905-11.404 23.06-22.324 24.283 1.78 1.548 3.316 4.481 3.316 9.126 0 6.6-.08 11.897-.08 13.526 0 1.304.89 2.853 3.316 2.364 19.412-6.52 33.405-24.935 33.405-46.691C97.707 22 75.788 0 48.854 0z" fill="#fff"/>
        </svg>
    </div>`

    const githubElm = document.createElement('div')
    githubElm.style.display = 'flex'
    githubElm.style.justifyContent = 'center'
    githubElm.style.alignItems = 'center'
    githubElm.style.borderTop = '1px solid #424242'
    githubElm.style.padding = '4px 0'
    
    const githubLink = document.createElement('a')
    githubLink.style.color = 'white'
    githubLink.href = 'https://github.com/kishimisu/Gaussian-Splatting-WebGL'
    githubLink.textContent = 'github.com/Gaussian-Splatting-WebGL'
    githubLink.target = '_blank'
    githubLink.rel = 'noopener noreferrer'
    githubElm.innerHTML = githubLogo
    githubElm.appendChild(githubLink)

    gui.domElement.appendChild(githubElm)
}