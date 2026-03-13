/**
 * 3D时装换装器主应用程序
 * 基于Three.js构建，支持OBJ格式时装模型的加载和组合
 */

class FashionOutfitManager {
    constructor() {
        // Three.js 核心组件
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.controls = null;
        
        // 时装管理
        this.outfitItems = new Map(); // 存储所有时装物品
        this.currentOutfit = new Map(); // 当前搭配 - category -> Set of items
        this.loadedModels = new Map(); // 已加载的3D模型
        this.textureCache = new Map(); // 贴图缓存
        this.loadingTextures = new Set(); // 正在加载的贴图
        
        // 场景状态
        this.isWireframe = false;
        this.lightingMode = 'default';
        this.currentGender = 'male';
        this.currentBodyType = 'default'; // 当前人体类型
        this.availableBodyTypes = new Map(); // 可用的人体类型
        this.currentCategory = 'realistic'; // 默认场景分类：真实场景
        this.loadedScenes = new Map(); // 已加载的场景模型
        this.previewScenes = new Map(); // 预览场景模型
        this.sceneItems = null; // 场景数据，将在loadSampleData中初始化
        this.currentSubcategory = null;
        this.normalMapEnabled = true; // 法线贴图开关
        this.pbrEnabled = true; // PBR材质开关（默认启用）
        
        // 自动保存设置
        this.autoSaveEnabled = true; // 自动保存开关
        this.autoSaveInterval = null; // 自动保存定时器
        this.lastSaveTime = null; // 上次保存时间
        
        // 默认相机设置（调整为从上方斜视，类似第二张图的视角）
        this.defaultCameraSettings = {
            position: { x: 5, y: 5, z: 8 },
            target: { x: 0, y: 0, z: 0 }
        };
        
        // DOM 元素
        this.viewer = document.getElementById('viewer');
        this.itemsGrid = document.getElementById('itemsGrid');
        this.outfitItems = document.getElementById('outfitItems');
        this.loadingIndicator = document.getElementById('loadingIndicator');
        this.subcategories = document.getElementById('subcategories');
        
        this.init();
    }

    /**
     * 初始化应用程序
     */
    async init() {
        this.loadCameraSettings(); // 加载保存的相机设置
        await this.loadAssetsConfig(); // 加载资源配置文件
        this.initThreeJS();
        this.setupEventListeners();
        
        await this.loadSampleData();
        
        // 不再自动加载基础模型，改为手动加载
        // this.addBaseModel();
        
        this.render();
        this.initAutoRefresh(); // 启动自动刷新
        this.startAutoSave(); // 启动自动保存
        
        // 初始化当前模型列表UI
        this.updateCurrentModelsUI();
        
        // 检查是否有自动保存的数据可以恢复
        setTimeout(() => {
            if (this.restoreFromAutoSave()) {
                this.showNotification('已从自动保存恢复组合', 'info');
            }
        }, 1000);
    }

    /**
     * 加载资源配置文件
     */
    async loadAssetsConfig() {
        try {
            const response = await fetch('./assets_config.json');
            if (response.ok) {
                this.assetsConfig = await response.json();
                console.log('✅ 资源配置文件加载成功:', this.assetsConfig);
            } else {
                console.warn('⚠️ 资源配置文件加载失败，使用默认配置');
                this.assetsConfig = null;
            }
        } catch (error) {
            console.error('❌ 加载资源配置文件时出错:', error);
            this.assetsConfig = null;
        }
    }

    /**
     * 初始化Three.js场景
     */
    initThreeJS() {
        // 创建场景
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xf0f0f0);

        // 创建相机（减小FOV以降低透视变形）
        // FOV从75度降低到35度，可以显著减少透视效果
        this.camera = new THREE.PerspectiveCamera(
            35,  // 视场角：35度（原75度）- 更接近人眼自然视角，透视更柔和
            this.viewer.clientWidth / this.viewer.clientHeight,
            0.1,
            1000
        );
        // 使用保存的相机位置或默认位置
        this.camera.position.set(
            this.defaultCameraSettings.position.x,
            this.defaultCameraSettings.position.y,
            this.defaultCameraSettings.position.z
        );

        // 创建渲染器（优化PBR渲染）
        this.renderer = new THREE.WebGLRenderer({ 
            antialias: true,
            powerPreference: "high-performance"
        });
        this.renderer.setSize(this.viewer.clientWidth, this.viewer.clientHeight);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        
        // PBR渲染优化设置
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.0;
        if (this.renderer.outputColorSpace !== undefined) {
            this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        }
        if (this.renderer.useLegacyLights !== undefined) {
            this.renderer.useLegacyLights = false; // 使用新的光照系统
        }
        
        this.viewer.appendChild(this.renderer.domElement);

        // 添加轨道控制器
        this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.05;
        this.controls.enableZoom = true;
        this.controls.enablePan = true;
        
        // 设置旋转中心点为模型中心（原点）
        this.controls.target.set(0, 0, 0);
        this.controls.update();

        // 设置光照
        this.setupLighting();

        // 添加基础网格和坐标轴
        this.addHelpers();

        // 处理窗口大小变化
        window.addEventListener('resize', () => this.onWindowResize());
    }

    /**
     * 设置场景光照（优化为PBR材质专用照明）
     */
    setupLighting() {
        // 清除旧的光源（如果存在）
        if (this.ambientLight) this.scene.remove(this.ambientLight);
        if (this.hemisphereLight) this.scene.remove(this.hemisphereLight);
        if (this.keyLight) this.scene.remove(this.keyLight);
        if (this.fillLight1) this.scene.remove(this.fillLight1);
        if (this.fillLight2) this.scene.remove(this.fillLight2);
        if (this.backLight) this.scene.remove(this.backLight);
        if (this.topLight) this.scene.remove(this.topLight);
        
        // 半球光 - 模拟天空和地面反射，对PBR材质非常重要
        // 天空色（上方）更亮，地面色（下方）稍暗
        const hemisphereLight = new THREE.HemisphereLight(
            0xffffff,  // 天空颜色（白色）
            0x444444,  // 地面颜色（深灰色）
            0.1        // 强度（默认值）
        );
        this.scene.add(hemisphereLight);
        
        // 环境光 - 提供均匀的基础亮度（降低强度，因为半球光已经提供了环境照明）
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.2);
        this.scene.add(ambientLight);

        // 主光源 - 从前方偏上照射，增强强度以匹配专业查看器
        const keyLight = new THREE.DirectionalLight(0xffffff, 0.3);
        keyLight.position.set(5, 8, 5);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.width = 2048;
        keyLight.shadow.mapSize.height = 2048;
        keyLight.shadow.camera.near = 0.5;
        keyLight.shadow.camera.far = 50;
        keyLight.shadow.camera.left = -10;
        keyLight.shadow.camera.right = 10;
        keyLight.shadow.camera.top = 10;
        keyLight.shadow.camera.bottom = -10;
        this.scene.add(keyLight);

        // 补光 - 从左侧照射（增强强度）
        const fillLight1 = new THREE.DirectionalLight(0xffffff, 0.1);
        fillLight1.position.set(-8, 4, 4);
        this.scene.add(fillLight1);

        // 补光 - 从右侧照射（增强强度）
        const fillLight2 = new THREE.DirectionalLight(0xffffff, 0.1);
        fillLight2.position.set(8, 4, 4);
        this.scene.add(fillLight2);

        // 背光 - 从后方照射，增加轮廓和立体感
        const backLight = new THREE.DirectionalLight(0xffffff, 0.3);
        backLight.position.set(-3, 5, -8);
        this.scene.add(backLight);

        // 顶部补光 - 从上方照射，减少顶部阴影
        const topLight = new THREE.DirectionalLight(0xffffff, 0.2);
        topLight.position.set(0, 10, 0);
        this.scene.add(topLight);

        // 保存所有光源引用（用于跟随相机和切换光照模式）
        this.keyLight = keyLight;
        this.fillLight1 = fillLight1;
        this.fillLight2 = fillLight2;
        this.backLight = backLight;
        this.topLight = topLight;
        this.ambientLight = ambientLight;
        this.hemisphereLight = hemisphereLight;
        
        // 保存灯光相对于相机的初始偏移量
        this.lightOffsets = {
            key: new THREE.Vector3(5, 8, 5),
            fill1: new THREE.Vector3(-8, 4, 4),
            fill2: new THREE.Vector3(8, 4, 4),
            back: new THREE.Vector3(-3, 5, -8),
            top: new THREE.Vector3(0, 10, 0)
        };
        
        // 配置渲染器以支持更好的PBR渲染
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.0;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        
        console.log('✅ 灯光系统已优化为PBR专用配置');
    }

    /**
     * 添加辅助工具
     */
    addHelpers() {
        // 坐标轴（更明显，绿色Y轴，红色X轴，蓝色Z轴）
        const axesHelper = new THREE.AxesHelper(5);
        this.scene.add(axesHelper);

        // 网格（浅灰色，更明显，类似第二张图）
        this.gridHelper = new THREE.GridHelper(20, 20, 0xcccccc, 0xdddddd);
        this.scene.add(this.gridHelper);
        this.gridVisible = true; // 默认显示网格
        
        // 在原点添加一个小球体作为参考点（红色，类似第二张图）
        const originGeometry = new THREE.SphereGeometry(0.1, 16, 16);
        const originMaterial = new THREE.MeshBasicMaterial({ color: 0xff0000 });
        const originSphere = new THREE.Mesh(originGeometry, originMaterial);
        originSphere.position.set(0, 0, 0);
        this.scene.add(originSphere);
    }
    
    /**
     * 切换网格显示/隐藏
     */
    toggleGrid() {
        if (this.gridHelper) {
            this.gridVisible = !this.gridVisible;
            this.gridHelper.visible = this.gridVisible;
            
            const toggleGridBtn = document.getElementById('toggleGrid');
            if (toggleGridBtn) {
                toggleGridBtn.textContent = this.gridVisible ? '隐藏网格' : '显示网格';
            }
            
            this.showNotification(this.gridVisible ? '网格已显示' : '网格已隐藏', 'info');
        }
    }

    /**
     * 添加基础人体模型（从OBJ文件加载）
     */
    addBaseModel() {
        // 第一步：选择模型文件
        const modelInput = document.createElement('input');
        modelInput.type = 'file';
        modelInput.accept = '.obj,.OBJ';
        modelInput.multiple = true;
        modelInput.style.display = 'none';
        
        modelInput.addEventListener('change', (event) => {
            const modelFiles = Array.from(event.target.files);
            if (modelFiles.length === 0) {
                console.warn('⚠️ 未选择任何模型文件');
                document.body.removeChild(modelInput);
                return;
            }
            
            console.log(`📁 用户选择了 ${modelFiles.length} 个模型文件:`, modelFiles.map(f => f.name));
            
            // 清理模型input元素
            document.body.removeChild(modelInput);
            
            // 询问是否加载贴图
            const loadTextures = confirm('是否要加载贴图文件？\n\n点击"确定"选择贴图文件\n点击"取消"仅加载模型（不加载贴图）');
            
            if (loadTextures) {
                // 第二步：选择贴图文件
                const textureInput = document.createElement('input');
                textureInput.type = 'file';
                textureInput.accept = '.jpg,.jpeg,.png,.tga,.JPG,.JPEG,.PNG,.TGA';
                textureInput.multiple = true;
                textureInput.style.display = 'none';
                
                textureInput.addEventListener('change', (event) => {
                    const textureFiles = Array.from(event.target.files);
                    console.log(`📁 用户选择了 ${textureFiles.length} 个贴图文件:`, textureFiles.map(f => f.name));
                    
                    // 加载模型和贴图
                    this.loadBaseModelFromFiles(modelFiles, textureFiles);
                    
                    // 清理input元素
                    document.body.removeChild(textureInput);
                });
                
                // 添加到页面
                document.body.appendChild(textureInput);
                // 直接触发点击（因为这是在用户点击确认后的回调中，属于用户激活上下文）
                // 注意：必须在用户交互的回调中直接调用，不能使用setTimeout
                try {
                    textureInput.click();
                } catch (error) {
                    console.error('❌ 无法打开文件选择对话框:', error);
                    this.showNotification('无法打开文件选择对话框，请重试', 'error');
                    document.body.removeChild(textureInput);
                }
            } else {
                console.log('用户选择不加载贴图，仅加载模型');
                // 直接加载模型，不加载贴图
                this.loadBaseModelFromFiles(modelFiles, []);
            }
        });
        
        // 添加到页面并立即触发点击
        document.body.appendChild(modelInput);
        // 直接点击，不需要setTimeout（因为这是用户点击按钮触发的）
        modelInput.click();
    }
    
    /**
     * 从用户选择的文件加载基础模型
     * @param {File[]} modelFiles - 模型文件列表
     * @param {File[]} textureFiles - 贴图文件列表（可选）
     */
    loadBaseModelFromFiles(modelFiles, textureFiles = []) {
        console.log(`🚀 开始加载 ${modelFiles.length} 个自定义模型文件...`);
        if (textureFiles.length > 0) {
            console.log(`📷 将加载 ${textureFiles.length} 个贴图文件`);
        }
        
        // 移除旧的基础模型
        if (this.baseModel) {
            this.scene.remove(this.baseModel);
            this.baseModel = null;
            this.updateCurrentModelsUI();
        }
        
        // 显示加载提示
        this.showLoading(true);
        
        // 创建贴图映射表（文件名 -> File对象）
        const textureMap = new Map();
        textureFiles.forEach(file => {
            const name = file.name.toLowerCase();
            textureMap.set(name, file);
        });
        
        // 保存用户选择的文件，以便导出时使用
        this.userSelectedModelFiles = modelFiles;
        this.userSelectedTextureFiles = textureFiles;
        
        // 创建OBJ加载器
        const loader = new THREE.OBJLoader();
        const loadedModels = [];
        let loadedCount = 0;
        
        // 检查是否有模型文件
        if (!modelFiles || modelFiles.length === 0) {
            console.error('❌ 错误：没有提供模型文件');
            this.showLoading(false);
            this.showNotification('未选择模型文件', 'error');
            return;
        }
        
        console.log(`\n========== 开始加载模型 ==========`);
        console.log(`📋 准备加载 ${modelFiles.length} 个模型文件`);
        console.log(`📋 准备加载 ${textureFiles.length} 个贴图文件`);
        
        // 加载所有模型文件
        modelFiles.forEach((file, index) => {
            console.log(`\n========== 处理文件 ${index + 1}/${modelFiles.length} ==========`);
            console.log(`📂 文件名: ${file.name}`);
            console.log(`📏 文件大小: ${(file.size / 1024).toFixed(2)} KB`);
            console.log(`📅 文件类型: ${file.type || '未指定'}`);
            
            if (file.size === 0) {
                console.error(`❌ 错误：文件 ${file.name} 大小为0，跳过`);
                loadedCount++;
                if (loadedCount === modelFiles.length && loadedModels.every(model => !model)) {
                    this.createFallbackBaseModel();
                    this.showLoading(false);
                    this.showNotification('所有模型文件无效', 'error');
                }
                return;
            }
            
            const reader = new FileReader();
            
            reader.onload = (e) => {
                console.log(`✅ 文件读取成功: ${file.name}`);
                console.log(`📖 内容长度: ${e.target.result.length} 字符`);
                console.log(`📖 内容前100字符:`, e.target.result.substring(0, 100));
                
                if (!e.target.result || e.target.result.length === 0) {
                    console.error(`❌ 错误：文件 ${file.name} 内容为空`);
                    loadedCount++;
                    if (loadedCount === modelFiles.length && loadedModels.every(model => !model)) {
                        this.createFallbackBaseModel();
                        this.showLoading(false);
                        this.showNotification('模型文件内容为空', 'error');
                    }
                    return;
                }
                
                try {
                    // 使用OBJLoader解析文件内容
                    console.log(`🔍 开始解析OBJ文件: ${file.name}`);
                    const object = loader.parse(e.target.result);
                    
                    console.log(`✅ 成功解析基础模型: ${file.name}`);
                    console.log(`📊 模型对象类型:`, object.type);
                    console.log(`📊 模型子对象数量:`, object.children.length);
                    
                    let meshCount = 0;
                    // 设置材质并加载贴图
                    object.traverse((child) => {
                        if (child.isMesh) {
                            meshCount++;
                            // 检查UV坐标是否存在
                            if (child.geometry.attributes.uv === undefined) {
                                console.warn('⚠️ 人体模型缺少UV坐标:', file.name);
                            } else {
                                console.log('✅ 人体模型UV坐标正常:', file.name, 'UV数量:', child.geometry.attributes.uv.count);
                            }
                            
                            // 为每个模型部分创建独立的材质
                            const baseName = file.name.replace(/\.(obj|OBJ)$/, '');
                            
                            const material = this.createMaterial({ 
                                color: 0xffffff, // 使用白色，让贴图颜色正确显示
                                side: THREE.DoubleSide
                            });
                            
                            console.log(`🎨 为模型部分 ${baseName} 创建独立材质 (${this.pbrEnabled ? 'PBR' : '传统'})`);
                            
                            // 保存模型信息用于贴图加载
                            child.userData.filename = file.name;
                            child.userData.category = 'BaseModel';
                            child.userData.modelPart = baseName;
                            child.userData.textureMap = textureMap; // 保存贴图映射表
                            
                            // 加载贴图（从用户选择的文件或BaseModel目录）
                            this.loadBaseModelTexturesFromFile(file, material, textureMap);
                            
                            // 确保材质颜色是白色，让贴图正确显示
                            material.color.setHex(0xffffff);
                            
                            child.material = material;
                            child.castShadow = true;
                            child.receiveShadow = true;
                        }
                    });
                    
                    console.log(`📊 模型包含 ${meshCount} 个Mesh对象`);
                    
                    if (meshCount === 0) {
                        console.warn('⚠️ 警告：模型没有包含任何Mesh对象，可能无法显示');
                    }
                    
                    // 计算模型包围盒并居中
                    const box = new THREE.Box3().setFromObject(object);
                    const size = box.getSize(new THREE.Vector3());
                    const center = box.getCenter(new THREE.Vector3());
                    
                    console.log(`📏 模型尺寸:`, size);
                    console.log(`📍 模型中心:`, center);
                    
                    // 如果模型有尺寸，进行居中
                    if (size.length() > 0) {
                        // 将模型中心移动到原点
                        object.position.sub(center);
                        
                        // 计算缩放比例，使模型最长边约为2个单位
                        const maxSize = Math.max(size.x, size.y, size.z);
                        const scale = maxSize > 0 ? 2 / maxSize : 1;
                        object.scale.set(scale, scale, scale);
                        
                        console.log(`🔧 模型已居中，缩放比例: ${scale.toFixed(3)}`);
                    } else {
                        // 如果模型没有尺寸，使用默认设置
                        object.position.set(0, 0, 0);
                        object.scale.set(1, 1, 1);
                        console.warn('⚠️ 模型没有有效尺寸，使用默认位置和缩放');
                    }
                    
                    loadedModels[index] = object;
                    loadedCount++;
                    
                    // 当所有模型都加载完成时
                    if (loadedCount === modelFiles.length) {
                        // 创建组合模型
                        const combinedModel = new THREE.Group();
                        loadedModels.forEach(model => {
                            if (model) {
                                combinedModel.add(model);
                            }
                        });
                        
                        // 保存并添加到场景
                        this.baseModel = combinedModel;
                        this.scene.add(combinedModel);
                        
                        // 计算组合模型的包围盒
                        const finalBox = new THREE.Box3().setFromObject(combinedModel);
                        const finalSize = finalBox.getSize(new THREE.Vector3());
                        const finalCenter = finalBox.getCenter(new THREE.Vector3());
                        
                        console.log(`🎉 成功加载${loadedCount}个基础模型文件，组合模型已添加到场景`);
                        
                        // 更新当前模型列表UI
                        this.updateCurrentModelsUI();
                        console.log(`📏 组合模型尺寸:`, finalSize);
                        console.log(`📍 组合模型中心:`, finalCenter);
                        console.log(`👁️ 场景中的对象数量:`, this.scene.children.length);
                        
                        // 调整相机位置以查看模型
                        if (finalSize.length() > 0) {
                            const maxSize = Math.max(finalSize.x, finalSize.y, finalSize.z);
                            const cameraDistance = maxSize * 2;
                            this.camera.position.set(cameraDistance, cameraDistance * 0.5, cameraDistance);
                            this.controls.target.copy(finalCenter);
                            this.controls.update();
                            console.log(`📷 相机已调整到合适位置:`, this.camera.position);
                        }
                        
                        // 强制渲染多次，确保显示
                        for (let i = 0; i < 3; i++) {
                            setTimeout(() => {
                                this.render();
                                console.log(`🔄 强制渲染 ${i + 1}/3`);
                            }, i * 100);
                        }
                        
                        // 验证模型是否在场景中
                        setTimeout(() => {
                            const modelInScene = this.scene.children.includes(combinedModel);
                            console.log(`🔍 验证模型是否在场景中: ${modelInScene}`);
                            if (!modelInScene) {
                                console.error('❌ 模型未正确添加到场景！');
                                this.scene.add(combinedModel);
                                this.render();
                            }
                            
                            // 检查场景中所有对象
                            console.log(`📋 场景中的所有对象:`, this.scene.children.map(child => ({
                                type: child.type,
                                name: child.name,
                                children: child.children.length
                            })));
                        }, 500);
                        
                        this.showLoading(false);
                        this.showNotification('人体模型加载成功', 'success');
                    }
                } catch (error) {
                    console.error(`❌ 解析模型文件失败: ${file.name}`);
                    console.error(`❌ 错误详情:`, error);
                    console.error(`❌ 错误堆栈:`, error.stack);
                    console.error(`❌ 文件内容前100字符:`, e.target.result.substring(0, 100));
                    loadedCount++;
                    
                    // 如果所有文件都加载失败，使用备用模型
                    if (loadedCount === modelFiles.length && loadedModels.every(model => !model)) {
                        console.log('⚠️ 所有基础模型文件加载失败，使用备用的简单几何体模型');
                        this.createFallbackBaseModel();
                        this.showLoading(false);
                        this.showNotification('模型加载失败，已使用备用模型', 'warning');
                    } else if (loadedCount === modelFiles.length) {
                        // 部分文件加载成功
                        const combinedModel = new THREE.Group();
                        loadedModels.forEach(model => {
                            if (model) {
                                combinedModel.add(model);
                            }
                        });
                        
                        if (combinedModel.children.length > 0) {
                            this.baseModel = combinedModel;
                            this.scene.add(combinedModel);
                            console.log(`✅ 成功加载${combinedModel.children.length}个基础模型文件`);
                            this.showLoading(false);
                            this.showNotification(`成功加载 ${combinedModel.children.length} 个模型文件`, 'success');
                        } else {
                            console.log('⚠️ 没有成功加载任何模型文件，使用备用模型');
                            this.createFallbackBaseModel();
                            this.showLoading(false);
                            this.showNotification('模型加载失败，已使用备用模型', 'warning');
                        }
                    }
                }
            };
            
            reader.onerror = (error) => {
                console.error(`❌ 读取文件失败: ${file.name}`);
                console.error(`❌ 错误详情:`, error);
                console.error(`❌ 错误类型:`, error.type);
                loadedCount++;
                
                if (loadedCount === modelFiles.length && loadedModels.every(model => !model)) {
                    this.createFallbackBaseModel();
                    this.showLoading(false);
                    this.showNotification('文件读取失败，已使用备用模型', 'warning');
                }
            };
            
            // 读取文件内容
            try {
                reader.readAsText(file);
                console.log(`✅ 已启动文件读取: ${file.name}`);
            } catch (error) {
                console.error(`❌ 启动文件读取失败: ${file.name}`, error);
                loadedCount++;
                
                if (loadedCount === modelFiles.length && loadedModels.every(model => !model)) {
                    this.createFallbackBaseModel();
                    this.showLoading(false);
                    this.showNotification('文件读取启动失败，已使用备用模型', 'warning');
                }
            }
        });
        
        // 如果没有任何文件开始加载，显示错误
        if (modelFiles.length === 0) {
            console.error('❌ 没有选择任何模型文件');
            this.showLoading(false);
            this.showNotification('未选择模型文件', 'error');
        }
    }
    
    /**
     * 从文件加载基础模型贴图
     * @param {File} file - 模型文件
     * @param {THREE.Material} material - 材质对象
     * @param {Map} textureMap - 用户选择的贴图文件映射表（可选）
     */
    loadBaseModelTexturesFromFile(file, material, textureMap = null) {
        const baseName = file.name.replace(/\.(obj|OBJ)$/, '');
        const formats = ['jpg', 'png', 'tga', 'JPG', 'PNG', 'TGA'];
        const textureLoader = new THREE.TextureLoader();
        
        // 辅助函数：从用户选择的文件加载贴图
        const loadTextureFromUserFile = (textureType, patterns, callback) => {
            if (!textureMap || textureMap.size === 0) {
                callback(null);
                return;
            }
            
            // 尝试匹配贴图文件名
            for (const [fileName, textureFile] of textureMap.entries()) {
                const lowerBaseName = baseName.toLowerCase();
                for (const pattern of patterns) {
                    const patternLower = pattern.toLowerCase();
                    // 检查文件名是否匹配（例如：model_d.jpg 匹配 baseName + '_d'）
                    if (fileName.includes(lowerBaseName + patternLower) || 
                        fileName.includes(patternLower) && fileName.includes(lowerBaseName)) {
                        console.log(`🔍 找到匹配的${textureType}贴图: ${textureFile.name}`);
                        
                        const reader = new FileReader();
                        reader.onload = (e) => {
                            const img = new Image();
                            img.onload = () => {
                                const texture = new THREE.Texture(img);
                                texture.needsUpdate = true;
                                texture.wrapS = THREE.RepeatWrapping;
                                texture.wrapT = THREE.RepeatWrapping;
                                texture.generateMipmaps = true;
                                texture.flipY = true;
                                
                                // 设置色彩空间：颜色贴图使用SRGB，非颜色贴图使用Linear
                                if (textureType === 'diffuse' || textureType === 'specular') {
                                    // 颜色贴图使用SRGB色彩空间
                                    if (texture.colorSpace !== undefined) {
                                        texture.colorSpace = THREE.SRGBColorSpace;
                                    }
                                } else {
                                    // 法线、粗糙度、金属度、AO等非颜色贴图使用Linear色彩空间
                                    if (texture.colorSpace !== undefined) {
                                        texture.colorSpace = THREE.LinearSRGBColorSpace;
                                    }
                                }
                                
                                callback(texture);
                            };
                            img.src = e.target.result;
                        };
                        reader.readAsDataURL(textureFile);
                        return;
                    }
                }
            }
            callback(null);
        };
        
        // 加载Diffuse贴图（优先从用户选择的文件）
        const diffusePatterns = ['_d', '_D', '_diffuse', '_Diffuse', '_albedo', '_Albedo'];
        loadTextureFromUserFile('diffuse', diffusePatterns, (diffuseMap) => {
            if (diffuseMap) {
                // 确保颜色贴图使用SRGB色彩空间
                if (diffuseMap.colorSpace !== undefined && diffuseMap.colorSpace !== THREE.SRGBColorSpace) {
                    diffuseMap.colorSpace = THREE.SRGBColorSpace;
                    diffuseMap.needsUpdate = true;
                    console.log('🔧 修正Diffuse贴图色彩空间为SRGB（用户文件）');
                }
                material.map = diffuseMap;
                // 确保材质颜色是白色
                material.color.setHex(0xffffff);
                material.needsUpdate = true;
                console.log('✅ 基础模型Diffuse贴图已应用（从用户选择的文件），材质颜色已设置为白色');
            } else {
                // 如果用户没有选择，尝试从BaseModel目录加载
                this.loadBaseModelTextureByTypeWithCache(baseName, 'diffuse', formats, textureLoader, (diffuseMap) => {
                    if (diffuseMap) {
                        // 确保颜色贴图使用SRGB色彩空间
                        if (diffuseMap.colorSpace !== undefined && diffuseMap.colorSpace !== THREE.SRGBColorSpace) {
                            diffuseMap.colorSpace = THREE.SRGBColorSpace;
                            diffuseMap.needsUpdate = true;
                            console.log('🔧 修正Diffuse贴图色彩空间为SRGB（BaseModel目录）');
                        }
                        material.map = diffuseMap;
                        // 确保材质颜色是白色
                        material.color.setHex(0xffffff);
                        material.needsUpdate = true;
                        console.log('✅ 基础模型Diffuse贴图已应用（从BaseModel目录），材质颜色已设置为白色');
                    }
                });
            }
        });
        
        // 加载法线贴图（优先从用户选择的文件）
        if (this.normalMapEnabled) {
            const normalPatterns = ['_n', '_N', '_normal', '_Normal'];
            loadTextureFromUserFile('normal', normalPatterns, (normalMap) => {
                if (normalMap) {
                    material.normalMap = normalMap;
                    material.normalScale = new THREE.Vector2(1, 1);
                    material.needsUpdate = true;
                    console.log('✅ 基础模型法线贴图已应用（从用户选择的文件）');
                } else {
                    // 如果用户没有选择，尝试从BaseModel目录加载
                    this.loadBaseModelTextureByTypeWithCache(baseName, 'normal', formats, textureLoader, (normalMap) => {
                        if (normalMap) {
                            material.normalMap = normalMap;
                            material.normalScale = new THREE.Vector2(1, 1);
                            material.needsUpdate = true;
                            console.log('✅ 基础模型法线贴图已应用（从BaseModel目录）');
                        }
                    });
                }
            });
        }
        
        // 根据材质类型加载PBR或传统贴图
        if (this.pbrEnabled && material.isMeshStandardMaterial) {
            // PBR材质：加载PBR贴图（优先从用户选择的文件）
            const roughnessPatterns = ['_r', '_R', '_roughness', '_Roughness', '_rough', '_Rough'];
            loadTextureFromUserFile('roughness', roughnessPatterns, (roughnessMap) => {
                if (roughnessMap) {
                    material.roughnessMap = roughnessMap;
                    material.roughness = 1.0;
                    material.needsUpdate = true;
                    console.log('✅ 基础模型粗糙度贴图已应用（从用户选择的文件）');
                } else {
                    this.loadBaseModelTextureByTypeWithCache(baseName, 'roughness', formats, textureLoader, (roughnessMap) => {
                        if (roughnessMap) {
                            material.roughnessMap = roughnessMap;
                            material.roughness = 1.0;
                            material.needsUpdate = true;
                            console.log('✅ 基础模型粗糙度贴图已应用（从BaseModel目录）');
                        }
                    });
                }
            });
            
            const metalnessPatterns = ['_m', '_M', '_metalness', '_Metalness', '_metal', '_Metal'];
            loadTextureFromUserFile('metalness', metalnessPatterns, (metalnessMap) => {
                if (metalnessMap) {
                    material.metalnessMap = metalnessMap;
                    material.metalness = 1.0;
                    material.needsUpdate = true;
                    console.log('✅ 基础模型金属度贴图已应用（从用户选择的文件）');
                } else {
                    this.loadBaseModelTextureByTypeWithCache(baseName, 'metalness', formats, textureLoader, (metalnessMap) => {
                        if (metalnessMap) {
                            material.metalnessMap = metalnessMap;
                            material.metalness = 1.0;
                            material.needsUpdate = true;
                            console.log('✅ 基础模型金属度贴图已应用（从BaseModel目录）');
                        }
                    });
                }
            });
            
            const aoPatterns = ['_ao', '_AO', '_ambient', '_Ambient', '_occlusion', '_Occlusion'];
            loadTextureFromUserFile('ao', aoPatterns, (aoMap) => {
                if (aoMap) {
                    material.aoMap = aoMap;
                    material.aoMapIntensity = 1.0;
                    material.needsUpdate = true;
                    console.log('✅ 基础模型环境光遮蔽贴图已应用（从用户选择的文件）');
                } else {
                    this.loadBaseModelTextureByTypeWithCache(baseName, 'ao', formats, textureLoader, (aoMap) => {
                        if (aoMap) {
                            material.aoMap = aoMap;
                            material.aoMapIntensity = 1.0;
                            material.needsUpdate = true;
                            console.log('✅ 基础模型环境光遮蔽贴图已应用（从BaseModel目录）');
                        }
                    });
                }
            });
        } else {
            // 传统材质：加载高光贴图（优先从用户选择的文件）
            const specularPatterns = ['_s', '_S', '_specular', '_Specular'];
            loadTextureFromUserFile('specular', specularPatterns, (specularMap) => {
                if (specularMap) {
                    material.specularMap = specularMap;
                    material.needsUpdate = true;
                    console.log('✅ 基础模型高光贴图已应用（从用户选择的文件）');
                } else {
                    this.loadBaseModelTextureByTypeWithCache(baseName, 'specular', formats, textureLoader, (specularMap) => {
                        if (specularMap) {
                            material.specularMap = specularMap;
                            material.needsUpdate = true;
                            console.log('✅ 基础模型高光贴图已应用（从BaseModel目录）');
                        }
                    });
                }
            });
        }
    }

    /**
     * 获取基础人体模型文件列表（支持多个同名文件）
     */
    async getBaseModelFiles(gender) {
        return new Promise((resolve, reject) => {
            // 首先尝试从配置文件获取BaseModel信息
            if (this.assetsConfig && this.assetsConfig.baseModel && this.assetsConfig.baseModel[gender]) {
                let baseModelFiles = this.assetsConfig.baseModel[gender].map(model => model.filename);
                
                // 如果指定了特定的人体类型，过滤出匹配的文件
                if (this.currentBodyType !== 'default') {
                    baseModelFiles = this.assetsConfig.baseModel[gender]
                        .filter(model => model.bodyType === this.currentBodyType)
                        .map(model => model.filename);
                    console.log(`🎯 过滤出人体类型 ${this.currentBodyType} 的模型文件:`, baseModelFiles);
                } else {
                    // 默认类型：加载所有默认类型的文件
                    baseModelFiles = this.assetsConfig.baseModel[gender]
                        .filter(model => model.bodyType === 'default')
                        .map(model => model.filename);
                    console.log(`🎯 过滤出默认类型的模型文件:`, baseModelFiles);
                }
                
                console.log(`📋 从配置文件获取${gender}基础模型文件:`, baseModelFiles);
                resolve(baseModelFiles);
                return;
            }
            
            // 如果配置文件没有BaseModel信息，返回空数组
            console.warn(`⚠️ 未找到${gender}基础模型配置，请确保使用新的命名规则`);
            resolve([]);
        });
    }

    /**
     * 加载基础人体模型（支持多个模型文件）
     */
    loadBaseModel(gender) {
        console.log(`🚀 开始加载${gender}基础模型...`);
        
        // 移除旧的基础模型
        if (this.baseModel) {
            this.scene.remove(this.baseModel);
            this.baseModel = null;
        }

        // 显示加载提示
        this.showLoading(true);

        // 获取所有匹配的基础模型文件
        this.getBaseModelFiles(gender).then(modelFiles => {
            console.log(`📋 获取到的${gender}模型文件列表:`, modelFiles);
            
            if (modelFiles.length === 0) {
                console.warn(`❌ 未找到${gender}基础模型文件，使用备用模型`);
                this.createFallbackBaseModel();
                this.showLoading(false);
                return;
            }

            console.log(`✅ 找到${modelFiles.length}个${gender}基础模型文件:`, modelFiles);

            // 创建OBJ加载器
            const loader = new THREE.OBJLoader();
            const loadedModels = [];
            let loadedCount = 0;

            // 加载所有模型文件
            modelFiles.forEach((modelFile, index) => {
                const modelPath = `assets/BaseModel/${modelFile}`;
                console.log(`🔄 开始加载模型文件: ${modelPath}`);
                
                loader.load(
                    modelPath,
                    (object) => {
                        // 加载成功
                        console.log(`✅ 成功加载基础模型: ${modelFile}`);
                        
                        // 设置材质并加载贴图
                        object.traverse((child) => {
                            if (child.isMesh) {
                                // 检查UV坐标是否存在（只检查，不修改）
                                if (child.geometry.attributes.uv === undefined) {
                                    console.warn('⚠️ 人体模型缺少UV坐标:', modelFile);
                                } else {
                                    console.log('✅ 人体模型UV坐标正常:', modelFile, 'UV数量:', child.geometry.attributes.uv.count);
                                }
                                
                                // 为每个模型部分创建独立的材质
                                const baseName = modelFile.replace(/\.(obj|OBJ)$/, '');
                                
                            const material = this.createMaterial({ 
                                color: 0xffffff, // 使用白色，让贴图颜色正确显示（不使用皮肤色，避免颜色变灰）
                                side: THREE.DoubleSide
                            });
                                
                                console.log(`🎨 为模型部分 ${baseName} 创建独立材质 (${this.pbrEnabled ? 'PBR' : '传统'})`);
                                
                                // 保存模型信息用于贴图加载
                                child.userData.filename = modelFile;
                                child.userData.category = 'BaseModel';
                                child.userData.modelPart = modelFile.replace(/\.(obj|OBJ)$/, ''); // 添加模型部分标识
                                
                                // 为每个模型部分加载专用贴图
                                this.loadBaseModelTextures(modelFile, material);
                                
                                // 确保材质颜色是白色，让贴图正确显示
                                material.color.setHex(0xffffff);
                                
                                child.material = material;
                                child.castShadow = true;
                                child.receiveShadow = true;
                                
                                console.log(`🎨 为模型部分 ${modelFile} 创建独立材质`);
                            }
                        });

                        // 调整模型位置和大小（如果需要）
                        object.position.set(0, 0, 0);
                        object.scale.set(1, 1, 1);

                        loadedModels[index] = object;
                        loadedCount++;

                        // 当所有模型都加载完成时
                        if (loadedCount === modelFiles.length) {
                            // 创建组合模型
                            const combinedModel = new THREE.Group();
                            loadedModels.forEach(model => {
                                if (model) {
                                    combinedModel.add(model);
                                }
                            });

                            // 保存并添加到场景
                            this.baseModel = combinedModel;
                            this.scene.add(combinedModel);
                            
                            console.log(`🎉 成功加载${loadedCount}个基础模型文件，组合模型已添加到场景`);
                            this.showLoading(false);
                        }
                    },
                    (xhr) => {
                        // 加载进度
                        const percentComplete = xhr.loaded / xhr.total * 100;
                        console.log(`📊 加载${modelFile}进度: ${percentComplete.toFixed(2)}%`);
                    },
                    (error) => {
                        // 单个文件加载失败
                        console.error(`❌ 加载基础模型失败: ${modelFile}`, error);
                        loadedCount++;

                        // 如果所有文件都加载失败，使用备用模型
                        if (loadedCount === modelFiles.length && loadedModels.every(model => !model)) {
                            console.log('⚠️ 所有基础模型文件加载失败，使用备用的简单几何体模型');
                            this.createFallbackBaseModel();
                            this.showLoading(false);
                        } else if (loadedCount === modelFiles.length) {
                            // 部分文件加载成功，使用成功的文件
                            const combinedModel = new THREE.Group();
                            loadedModels.forEach(model => {
                                if (model) {
                                    combinedModel.add(model);
                                }
                            });

                            if (combinedModel.children.length > 0) {
                                this.baseModel = combinedModel;
                                this.scene.add(combinedModel);
                                console.log(`✅ 成功加载${combinedModel.children.length}个基础模型文件`);
                            } else {
                                console.log('⚠️ 没有成功加载任何模型文件，使用备用模型');
                                this.createFallbackBaseModel();
                            }
                            this.showLoading(false);
                        }
                    }
                );
            });
        }).catch(error => {
            console.error('❌ 获取基础模型文件失败:', error);
            this.createFallbackBaseModel();
            this.showLoading(false);
        });
    }

    /**
     * 创建备用的简单基础模型（当OBJ加载失败时使用）
     */
    createFallbackBaseModel() {
        const group = new THREE.Group();
        
        // 头部
        const headGeometry = new THREE.SphereGeometry(0.3, 16, 16);
        const headMaterial = new THREE.MeshLambertMaterial({ color: 0xffdbac });
        const head = new THREE.Mesh(headGeometry, headMaterial);
        head.position.y = 1.5;
        group.add(head);

        // 身体
        const bodyGeometry = new THREE.CylinderGeometry(0.2, 0.3, 1, 16);
        const bodyMaterial = new THREE.MeshLambertMaterial({ color: 0xffdbac });
        const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
        body.position.y = 0.5;
        group.add(body);

        // 手臂
        const armGeometry = new THREE.CylinderGeometry(0.08, 0.1, 0.8, 16);
        const armMaterial = new THREE.MeshLambertMaterial({ color: 0xffdbac });
        
        const leftArm = new THREE.Mesh(armGeometry, armMaterial);
        leftArm.position.set(-0.4, 0.5, 0);
        leftArm.rotation.z = Math.PI / 4;
        group.add(leftArm);

        const rightArm = new THREE.Mesh(armGeometry, armMaterial);
        rightArm.position.set(0.4, 0.5, 0);
        rightArm.rotation.z = -Math.PI / 4;
        group.add(rightArm);

        // 腿部
        const legGeometry = new THREE.CylinderGeometry(0.08, 0.1, 1, 16);
        const legMaterial = new THREE.MeshLambertMaterial({ color: 0xffdbac });
        
        const leftLeg = new THREE.Mesh(legGeometry, legMaterial);
        leftLeg.position.set(-0.15, -0.7, 0);
        group.add(leftLeg);

        const rightLeg = new THREE.Mesh(legGeometry, legMaterial);
        rightLeg.position.set(0.15, -0.7, 0);
        group.add(rightLeg);

        this.baseModel = group;
        this.scene.add(group);
    }

    /**
     * 更新人体类型选择器（别名方法，用于自动刷新客户端）
     */
    updateBodyTypeSelector() {
        this.updateBodyTypeOptions();
    }

    /**
     * 更新人体类型选择选项
     */
    updateBodyTypeOptions() {
        console.log('🔄 开始更新人体类型选项...');
        const select = document.getElementById('bodyTypeSelect');
        const currentGender = this.currentGender;
        
        if (!select) {
            console.error('❌ 找不到bodyTypeSelect元素');
            return;
        }
        
        console.log(`📋 当前性别: ${currentGender}, 资源配置:`, this.assetsConfig);
        
        // 清空现有选项
        select.innerHTML = '';
        
        // 添加默认选项
        const defaultOption = document.createElement('option');
        defaultOption.value = 'default';
        defaultOption.textContent = '默认';
        select.appendChild(defaultOption);
        
        // 从资源配置中获取可用的人体类型
        if (this.assetsConfig && this.assetsConfig.baseModel) {
            const genderConfig = this.assetsConfig.baseModel[currentGender];
            console.log(`📋 ${currentGender}性别配置:`, genderConfig);
            
            if (genderConfig && genderConfig.length > 0) {
                const bodyTypes = new Set();
                
                // 解析模型文件名，提取人体类型
                genderConfig.forEach(model => {
                    if (model.bodyType) {
                        bodyTypes.add(model.bodyType);
                    }
                });
                
                console.log(`📋 发现的人体类型:`, Array.from(bodyTypes));
                
                // 添加人体类型选项
                bodyTypes.forEach(bodyType => {
                    if (bodyType !== 'default') {
                        const option = document.createElement('option');
                        option.value = bodyType;
                        option.textContent = this.getBodyTypeDisplayName(bodyType);
                        select.appendChild(option);
                        console.log(`✅ 添加人体类型选项: ${bodyType} -> ${this.getBodyTypeDisplayName(bodyType)}`);
                    }
                });
            } else {
                console.warn(`⚠️ ${currentGender}性别没有找到模型配置`);
            }
        } else {
            console.warn('⚠️ 资源配置不可用');
        }
        
        // 设置当前选择
        select.value = this.currentBodyType;
        this.updateCurrentBodyTypeDisplay(); // 这个函数现在会安全处理元素不存在的情况
        
        console.log(`✅ 人体类型选项更新完成 - 性别: ${currentGender}, 当前类型: ${this.currentBodyType}`);
    }

    /**
     * 获取人体类型显示名称
     */
    getBodyTypeDisplayName(bodyType) {
        // 直接使用模型文件名中的标识符，不进行翻译
        return bodyType;
    }

    /**
     * 更新当前人体类型显示
     */
    updateCurrentBodyTypeDisplay() {
        const displayElement = document.getElementById('currentBodyType');
        if (!displayElement) {
            // 元素不存在（已移除），直接返回
            return;
        }
        const displayName = this.getBodyTypeDisplayName(this.currentBodyType);
        displayElement.textContent = displayName;
    }

    /**
     * 设置事件监听器
     */
    setupEventListeners() {
        // 身体部位切换
        // 按钮事件 - 添加安全检查
        const loadBaseModelBtn = document.getElementById('loadBaseModel');
        if (loadBaseModelBtn) {
            loadBaseModelBtn.addEventListener('click', () => this.addBaseModel());
        }
        
        // 场景分类按钮事件
        document.querySelectorAll('.body-part').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const category = e.target.dataset.category;
                if (category) {
                    // 移除所有按钮的active状态
                    document.querySelectorAll('.body-part').forEach(b => b.classList.remove('active'));
                    // 给当前点击的按钮添加active状态
                    e.target.classList.add('active');
                    
                    this.currentCategory = category;
                    await this.loadSubcategories(category);
                    await this.loadAllItemsForCategory(category);
                }
            });
        });
        
        const importOutfitBtn = document.getElementById('importOutfit');
        if (importOutfitBtn) {
            importOutfitBtn.addEventListener('click', () => this.importOutfit());
        }
        
        const saveOutfitBtn = document.getElementById('saveOutfit');
        if (saveOutfitBtn) {
            saveOutfitBtn.addEventListener('click', () => this.saveCurrentOutfit());
        }
        
        const resetOutfitBtn = document.getElementById('resetOutfit');
        if (resetOutfitBtn) {
            resetOutfitBtn.addEventListener('click', () => this.resetOutfit());
        }
        
        const resetCameraBtn = document.getElementById('resetCamera');
        if (resetCameraBtn) {
            resetCameraBtn.addEventListener('click', () => this.resetCamera());
        }
        
        const saveCameraViewBtn = document.getElementById('saveCameraView');
        if (saveCameraViewBtn) {
            saveCameraViewBtn.addEventListener('click', () => this.saveCameraSettings());
        }
        
        const toggleWireframeBtn = document.getElementById('toggleWireframe');
        if (toggleWireframeBtn) {
            toggleWireframeBtn.addEventListener('click', () => this.toggleWireframe());
        }
        
        const toggleGridBtn = document.getElementById('toggleGrid');
        if (toggleGridBtn) {
            toggleGridBtn.addEventListener('click', () => this.toggleGrid());
        }
        
        const toggleLightingBtn = document.getElementById('toggleLighting');
        if (toggleLightingBtn) {
            toggleLightingBtn.addEventListener('click', () => this.toggleLighting());
        }
        
        const openLightingPanelBtn = document.getElementById('openLightingPanel');
        if (openLightingPanelBtn) {
            openLightingPanelBtn.addEventListener('click', () => this.openLightingPanel());
        }
        
        const closeLightingPanelBtn = document.getElementById('closeLightingPanel');
        if (closeLightingPanelBtn) {
            closeLightingPanelBtn.addEventListener('click', () => this.closeLightingPanel());
        }
        
        const closeLightingPanelBtn2 = document.getElementById('closeLightingPanelBtn');
        if (closeLightingPanelBtn2) {
            closeLightingPanelBtn2.addEventListener('click', () => this.closeLightingPanel());
        }
        
        const resetLightingBtn = document.getElementById('resetLighting');
        if (resetLightingBtn) {
            resetLightingBtn.addEventListener('click', () => this.resetLighting());
        }
        
        // 初始化灯光控制面板
        this.initLightingPanel();
        
        const toggleNormalMapBtn = document.getElementById('toggleNormalMap');
        if (toggleNormalMapBtn) {
            toggleNormalMapBtn.addEventListener('click', () => this.toggleNormalMap());
        }
        
        const exportModelsBtn = document.getElementById('exportModels');
        if (exportModelsBtn) {
            exportModelsBtn.addEventListener('click', () => this.exportCurrentOutfit());
        }
        
        const refreshResourcesBtn = document.getElementById('refreshResources');
        if (refreshResourcesBtn) {
            refreshResourcesBtn.addEventListener('click', () => this.refreshResources());
        }
        
        // 材质控制面板
        const openMaterialPanelBtn = document.getElementById('openMaterialPanel');
        if (openMaterialPanelBtn) {
            openMaterialPanelBtn.addEventListener('click', () => this.openMaterialPanel());
        }
        
        const closeMaterialPanelBtn = document.getElementById('closeMaterialPanel');
        if (closeMaterialPanelBtn) {
            closeMaterialPanelBtn.addEventListener('click', () => this.closeMaterialPanel());
        }
        
        const closeMaterialPanelBtn2 = document.getElementById('closeMaterialPanelBtn');
        if (closeMaterialPanelBtn2) {
            closeMaterialPanelBtn2.addEventListener('click', () => this.closeMaterialPanel());
        }
        
        const resetMaterialBtn = document.getElementById('resetMaterial');
        if (resetMaterialBtn) {
            resetMaterialBtn.addEventListener('click', () => this.resetMaterial());
        }
        
        // 初始化材质控制面板
        this.initMaterialPanel();
        
        // 材质诊断按钮
        const diagnoseMaterialsBtn = document.getElementById('diagnoseMaterials');
        if (diagnoseMaterialsBtn) {
            diagnoseMaterialsBtn.addEventListener('click', () => {
                const issues = this.diagnoseMaterialSettings();
                if (issues.length > 0) {
                    const fix = confirm(`发现 ${issues.length} 个问题，是否自动修复？`);
                    if (fix) {
                        this.fixMaterialIssues();
                    }
                } else {
                    this.showNotification('未发现问题', 'success');
                }
            });
        }
        
        // 页面卸载时保存当前状态
        window.addEventListener('beforeunload', () => {
            this.autoSave();
        });
    }

    /**
     * 加载场景数据（从配置文件或示例数据）
     */
    async loadSampleData() {
        // 先初始化默认场景数据，确保始终有数据可用
        this.sceneItems = this.getDefaultSceneData();
        
        // 尝试从配置文件加载
        try {
            console.log('🔄 正在从 assets_config.json 加载场景资源...');
            const response = await fetch('assets_config.json');
            if (response.ok) {
                const configData = await response.json();
                // 检查是否有场景数据
                if (configData.scenes) {
                    // 合并配置文件中的场景数据和默认数据
                    this.sceneItems = { ...this.sceneItems, ...configData.scenes };
                    console.log('✓ 已从 assets_config.json 加载场景资源');
                } else {
                    console.log('ℹ️ 配置文件中没有场景数据，使用默认场景数据');
                }
            } else {
                console.warn('assets_config.json 响应异常:', response.status);
            }
        } catch (error) {
            console.warn('无法加载 assets_config.json，使用默认场景数据:', error);
        }
        
        // 确保场景数据已初始化后，加载界面
        if (this.currentCategory) {
            console.log('重新加载场景类别界面:', this.currentCategory);
            await this.loadSubcategories(this.currentCategory);
            await this.loadAllItemsForCategory(this.currentCategory);
        }
    }
    
    /**
     * 获取默认场景数据
     */
    getDefaultSceneData() {
        return {
            realistic: {
                subcategories: ['室内', '室外', '自然', '城市'],
                items: [
                    { name: '现代客厅', icon: '🏠', file: 'modern_living_room.obj', subcategory: '室内' },
                    { name: '办公室', icon: '🏢', file: 'office.obj', subcategory: '室内' },
                    { name: '海滩', icon: '🏖️', file: 'beach.obj', subcategory: '室外' },
                    { name: '公园', icon: '🌳', file: 'park.obj', subcategory: '室外' },
                    { name: '森林', icon: '🌲', file: 'forest.obj', subcategory: '自然' },
                    { name: '城市街道', icon: '🏙️', file: 'city_street.obj', subcategory: '城市' }
                ]
            },
            movie: {
                subcategories: ['科幻', '古装', '现代', '西部', '恐怖'],
                items: [
                    { name: '太空站', icon: '🚀', file: 'space_station.obj', subcategory: '科幻' },
                    { name: '古代宫殿', icon: '🏛️', file: 'ancient_palace.obj', subcategory: '古装' },
                    { name: '现代都市', icon: '🌆', file: 'modern_city.obj', subcategory: '现代' },
                    { name: '西部小镇', icon: '🤠', file: 'western_town.obj', subcategory: '西部' },
                    { name: '恐怖场景', icon: '👻', file: 'horror_scene.obj', subcategory: '恐怖' }
                ]
            },
            anime: {
                subcategories: ['校园', '奇幻', '未来', '魔法'],
                items: [
                    { name: '学校教室', icon: '🏫', file: 'school_classroom.obj', subcategory: '校园' },
                    { name: '奇幻世界', icon: '🌈', file: 'fantasy_world.obj', subcategory: '奇幻' },
                    { name: '未来都市', icon: '🔮', file: 'future_city.obj', subcategory: '未来' },
                    { name: '魔法世界', icon: '✨', file: 'magic_world.obj', subcategory: '魔法' }
                ]
            },
            memorable: {
                subcategories: ['结婚', '毕业', '聚会', '生日', '旅行', '节日'],
                items: [
                    // 结婚场景
                    { name: '教堂婚礼', icon: '⛪', file: 'wedding/church_wedding.obj', subcategory: '结婚' },
                    { name: '户外婚礼', icon: '🌺', file: 'wedding/outdoor_wedding.obj', subcategory: '结婚' },
                    { name: '酒店婚礼', icon: '🏨', file: 'wedding/hotel_wedding.obj', subcategory: '结婚' },
                    { name: '花园婚礼', icon: '🌷', file: 'wedding/garden_wedding.obj', subcategory: '结婚' },
                    // 毕业场景
                    { name: '毕业礼堂', icon: '🎓', file: 'graduation/graduation_hall.obj', subcategory: '毕业' },
                    { name: '校园广场', icon: '🏛️', file: 'graduation/campus_square.obj', subcategory: '毕业' },
                    { name: '户外毕业', icon: '🌳', file: 'graduation/outdoor_graduation.obj', subcategory: '毕业' },
                    // 聚会场景
                    { name: '派对房间', icon: '🎉', file: 'party/party_room.obj', subcategory: '聚会' },
                    { name: '户外派对', icon: '🎊', file: 'party/outdoor_party.obj', subcategory: '聚会' },
                    { name: '夜店', icon: '🎵', file: 'party/nightclub.obj', subcategory: '聚会' },
                    // 生日场景
                    { name: '生日房间', icon: '🎂', file: 'birthday/birthday_room.obj', subcategory: '生日' },
                    { name: '户外生日', icon: '🎈', file: 'birthday/outdoor_birthday.obj', subcategory: '生日' },
                    { name: '主题生日', icon: '🎁', file: 'birthday/themed_birthday.obj', subcategory: '生日' },
                    // 其他纪念时刻场景
                    { name: '旅行景点', icon: '✈️', file: 'travel_scene.obj', subcategory: '旅行' },
                    { name: '节日场景', icon: '🎆', file: 'festival_scene.obj', subcategory: '节日' }
                ]
            },
            cat: {
                subcategories: ['室内', '户外', '玩具'],
                items: [
                    { name: '猫咪房间', icon: '🐱', file: 'cat_room.obj', subcategory: '室内' },
                    { name: '猫咪花园', icon: '🌿', file: 'cat_garden.obj', subcategory: '户外' },
                    { name: '猫咪乐园', icon: '🎪', file: 'cat_playground.obj', subcategory: '玩具' }
                ]
            },
            dog: {
                subcategories: ['室内', '户外', '玩具'],
                items: [
                    { name: '狗狗房间', icon: '🐶', file: 'dog_room.obj', subcategory: '室内' },
                    { name: '户外场景', icon: '🏞️', file: 'dog_outdoor.obj', subcategory: '户外' },
                    { name: '狗狗公园', icon: '🌳', file: 'dog_park.obj', subcategory: '玩具' }
                ]
            },
            pets: {
                subcategories: ['鸟类', '小动物', '水族', '其他'],
                items: [
                    { name: '鸟类场景', icon: '🐦', file: 'bird_scene.obj', subcategory: '鸟类' },
                    { name: '小动物场景', icon: '🐰', file: 'small_animal_scene.obj', subcategory: '小动物' },
                    { name: '水族场景', icon: '🐠', file: 'aquarium_scene.obj', subcategory: '水族' },
                    { name: '其他宠物场景', icon: '🐾', file: 'other_pets_scene.obj', subcategory: '其他' }
                ]
            }
        };
    }
    
    /**
     * 加载子分类（旧版时装系统，保留用于兼容）
     */
    loadSubcategoriesOld(category) {
        const genderData = this.outfitItems[this.currentGender];
        if (!genderData) return;
        
        const categoryData = genderData[category];
        if (!categoryData) return;

        this.subcategories.innerHTML = '';
        
        categoryData.subcategories.forEach(subcategory => {
            const subcategoryBtn = document.createElement('button');
            subcategoryBtn.className = 'subcategory';
            subcategoryBtn.textContent = subcategory;
            subcategoryBtn.dataset.subcategory = subcategory;
            
            subcategoryBtn.addEventListener('click', (e) => {
                document.querySelectorAll('.subcategory').forEach(btn => btn.classList.remove('active'));
                e.target.classList.add('active');
                this.currentSubcategory = subcategory;
                this.loadItemsForSubcategory(category, subcategory);
            });
            
            this.subcategories.appendChild(subcategoryBtn);
        });
    }
    
    /**
     * 加载场景子分类（从文件系统自动生成）
     */
    async loadSubcategories(category) {
        console.log('=== 加载场景子分类（自动生成）===');
        console.log('场景分类:', category);
        
        this.subcategories.innerHTML = '';
        
        // 从文件系统自动扫描子目录作为场景类型
        // 由于浏览器限制，我们通过尝试访问已知的子目录来检测
        // 首先尝试从assets_config.json读取配置
        let subcategories = [];
        
        try {
            const response = await fetch('assets_config.json');
            if (response.ok) {
                const configData = await response.json();
                if (configData.scenes && configData.scenes[category] && configData.scenes[category].subcategories) {
                    subcategories = configData.scenes[category].subcategories;
                    console.log('从配置文件读取子分类:', subcategories);
                }
            }
        } catch (error) {
            console.warn('无法加载配置文件，使用默认子分类:', error);
        }
        
        // 如果配置文件中没有，尝试从文件系统扫描
        if (subcategories.length === 0) {
            // 尝试常见的子分类名称
            const commonSubcategories = ['室内', '室外', '自然', '城市', '科幻', '古装', '现代', '西部', '恐怖', 
                                        '校园', '奇幻', '未来', '魔法', '教堂', '户外', '酒店', '花园', '礼堂', 
                                        '夜店', 'KTV', '主题', '旅行', '节日', '日常', '特殊', '玩具', '公园', 
                                        '鸟类', '小动物', '水族', '其他'];
            
            // 通过检查文件是否存在来验证子分类
            // 注意：对于某些分类（如memorable），子分类是逻辑分类，不是物理目录
            for (const subcat of commonSubcategories) {
                // 对于 memorable 分类，子分类（结婚、毕业等）不是物理目录，跳过检查
                if (category === 'memorable') {
                    // 直接添加到列表，不检查物理目录
                    subcategories.push(subcat);
                    continue;
                }
                
                // 检查该子分类下是否有.obj文件
                const testPath = `assets/scenes/${category}/${subcat}/`;
                try {
                    // 尝试访问一个测试文件来验证目录是否存在
                    // 这里我们假设如果子分类存在，至少会有一个.obj文件
                    const testResponse = await fetch(testPath, { method: 'HEAD' });
                    if (testResponse.ok || testResponse.status === 403) {
                        // 403表示目录存在但无权限，也认为目录存在
                        subcategories.push(subcat);
                    }
                } catch (e) {
                    // 忽略错误，继续检查下一个（静默失败，不输出错误）
                }
            }
        }
        
        // 如果仍然没有找到，使用默认子分类（从硬编码数据中获取）
        if (subcategories.length === 0) {
            if (!this.sceneItems) {
                this.sceneItems = this.getDefaultSceneData();
            }
            const categoryData = this.sceneItems[category];
            if (categoryData && categoryData.subcategories) {
                subcategories = categoryData.subcategories;
                console.log('使用默认子分类:', subcategories);
            }
        }
        
        // 如果还是没有，创建一个"全部"子分类
        if (subcategories.length === 0) {
            subcategories = ['全部'];
        }
        
        // 渲染子分类按钮
        subcategories.forEach(subcategory => {
            const subcategoryBtn = document.createElement('button');
            subcategoryBtn.className = 'subcategory';
            subcategoryBtn.textContent = subcategory;
            subcategoryBtn.dataset.subcategory = subcategory;
            
            subcategoryBtn.addEventListener('click', async (e) => {
                document.querySelectorAll('.subcategory').forEach(btn => btn.classList.remove('active'));
                e.target.classList.add('active');
                this.currentSubcategory = subcategory;
                // 加载该子分类的场景模型
                await this.loadAllItemsForCategory(category, subcategory);
            });
            
            this.subcategories.appendChild(subcategoryBtn);
        });
        
        // 默认选中第一个子分类
        if (subcategories.length > 0) {
            const firstBtn = this.subcategories.querySelector('.subcategory');
            if (firstBtn) {
                firstBtn.classList.add('active');
                this.currentSubcategory = subcategories[0];
            }
        }
    }
    
    /**
     * 旧版时装数据加载（保留用于兼容）
     */
    loadOldFashionData() {
        return {
            male: {
                head: {
                    subcategories: ['帽子', '眼镜', '发饰'],
                    items: [
                        { name: '棒球帽', icon: '🧢', file: 'baseball_cap.obj', subcategory: '帽子' },
                        { name: '鸭舌帽', icon: '🎩', file: 'cap.obj', subcategory: '帽子' },
                        { name: '墨镜', icon: '🕶️', file: 'sunglasses.obj', subcategory: '眼镜' }
                    ]
                },
                torso: {
                    subcategories: ['衬衫', '外套', 'T恤'],
                    items: [
                        { name: '商务衬衫', icon: '👔', file: 'business_shirt.obj', subcategory: '衬衫' },
                        { name: '休闲夹克', icon: '🧥', file: 'casual_jacket.obj', subcategory: '外套' },
                        { name: 'T恤', icon: '👕', file: 't_shirt.obj', subcategory: 'T恤' }
                    ]
                },
                gloves: {
                    subcategories: ['长手套', '短手套', '露指手套'],
                    items: [
                        { name: '长手套', icon: '🧤', file: 'long_gloves.obj', subcategory: '长手套' },
                        { name: '短手套', icon: '🧤', file: 'short_gloves.obj', subcategory: '短手套' },
                        { name: '露指手套', icon: '🧤', file: 'fingerless_gloves.obj', subcategory: '露指手套' }
                    ]
                },
                legs: {
                    subcategories: ['裤子', '短裤'],
                    items: [
                        { name: '牛仔裤', icon: '👖', file: 'jeans.obj', subcategory: '裤子' },
                        { name: '休闲裤', icon: '👖', file: 'casual_pants.obj', subcategory: '裤子' },
                        { name: '短裤', icon: '🩳', file: 'shorts.obj', subcategory: '短裤' }
                    ]
                },
                feet: {
                    subcategories: ['运动鞋', '皮鞋', '靴子'],
                    items: [
                        { name: '运动鞋', icon: '👟', file: 'sneakers.obj', subcategory: '运动鞋' },
                        { name: '皮鞋', icon: '👞', file: 'dress_shoes.obj', subcategory: '皮鞋' },
                        { name: '靴子', icon: '👢', file: 'boots.obj', subcategory: '靴子' }
                    ]
                },
                accessories: {
                    subcategories: ['手表', '包包', '腰带'],
                    items: [
                        { name: '手表', icon: '⌚', file: 'watch.obj', subcategory: '手表' },
                        { name: '公文包', icon: '💼', file: 'briefcase.obj', subcategory: '包包' },
                        { name: '腰带', icon: '👔', file: 'belt.obj', subcategory: '腰带' }
                    ]
                }
            },
            female: {
                head: {
                    subcategories: ['帽子', '眼镜', '发饰'],
                    items: [
                        { name: '太阳帽', icon: '👒', file: 'sun_hat.obj', subcategory: '帽子' },
                        { name: '贝雷帽', icon: '🎩', file: 'beret.obj', subcategory: '帽子' },
                        { name: '眼镜', icon: '👓', file: 'glasses.obj', subcategory: '眼镜' }
                    ]
                },
                torso: {
                    subcategories: ['上衣', '外套', '连衣裙'],
                    items: [
                        { name: '衬衫', icon: '👔', file: 'shirt.obj', subcategory: '上衣' },
                        { name: '夹克', icon: '🧥', file: 'jacket.obj', subcategory: '外套' },
                        { name: '连衣裙', icon: '👗', file: 'dress.obj', subcategory: '连衣裙' }
                    ]
                },
                gloves: {
                    subcategories: ['长手套', '短手套', '露指手套'],
                    items: [
                        { name: '长手套', icon: '🧤', file: 'long_gloves.obj', subcategory: '长手套' },
                        { name: '短手套', icon: '🧤', file: 'short_gloves.obj', subcategory: '短手套' },
                        { name: '露指手套', icon: '🧤', file: 'fingerless_gloves.obj', subcategory: '露指手套' }
                    ]
                },
                legs: {
                    subcategories: ['裤子', '短裤', '裙子'],
                    items: [
                        { name: '牛仔裤', icon: '👖', file: 'jeans.obj', subcategory: '裤子' },
                        { name: '短裤', icon: '🩳', file: 'shorts.obj', subcategory: '短裤' },
                        { name: '裙子', icon: '👗', file: 'skirt.obj', subcategory: '裙子' }
                    ]
                },
                feet: {
                    subcategories: ['运动鞋', '高跟鞋', '靴子'],
                    items: [
                        { name: '运动鞋', icon: '👟', file: 'sneakers.obj', subcategory: '运动鞋' },
                        { name: '高跟鞋', icon: '👠', file: 'heels.obj', subcategory: '高跟鞋' },
                        { name: '靴子', icon: '👢', file: 'boots.obj', subcategory: '靴子' }
                    ]
                },
                accessories: {
                    subcategories: ['项链', '手表', '包包'],
                    items: [
                        { name: '项链', icon: '📿', file: 'necklace.obj', subcategory: '项链' },
                        { name: '手表', icon: '⌚', file: 'watch.obj', subcategory: '手表' },
                        { name: '包包', icon: '👜', file: 'bag.obj', subcategory: '包包' }
                    ]
                }
            }
        };
    }

    /**
     * 加载子分类（旧版时装系统，已废弃）
     */
    loadSubcategoriesOldFashion(category) {
        const genderData = this.outfitItems[this.currentGender];
        if (!genderData) return;
        
        const categoryData = genderData[category];
        if (!categoryData) return;

        this.subcategories.innerHTML = '';
        
        categoryData.subcategories.forEach(subcategory => {
            const subcategoryBtn = document.createElement('button');
            subcategoryBtn.className = 'subcategory';
            subcategoryBtn.textContent = subcategory;
            subcategoryBtn.dataset.subcategory = subcategory;
            
            subcategoryBtn.addEventListener('click', (e) => {
                document.querySelectorAll('.subcategory').forEach(btn => btn.classList.remove('active'));
                e.target.classList.add('active');
                this.currentSubcategory = subcategory;
                this.loadItemsForSubcategory(category, subcategory);
            });
            
            this.subcategories.appendChild(subcategoryBtn);
        });
    }

    /**
     * 加载指定类别的所有场景模型（从文件系统自动生成）
     */
    async loadAllItemsForCategory(category, subcategory = null) {
        console.log('=== 加载场景模型（自动生成）===');
        console.log('场景分类:', category);
        console.log('场景类型:', subcategory || '全部');
        
        this.itemsGrid.innerHTML = '';
        
        // 从文件系统自动扫描.obj文件
        let items = [];
        
        // 首先尝试从assets_config.json读取配置
        try {
            const response = await fetch('assets_config.json');
            if (response.ok) {
                const configData = await response.json();
                if (configData.scenes && configData.scenes[category] && configData.scenes[category].items) {
                    items = configData.scenes[category].items;
                    // 如果指定了子分类，进行过滤
                    if (subcategory && subcategory !== '全部') {
                        items = items.filter(item => item.subcategory === subcategory);
                    }
                    console.log('从配置文件读取场景模型:', items.length, '个');
                }
            }
        } catch (error) {
            console.warn('无法加载配置文件，从文件系统扫描:', error);
        }
        
        // 如果配置文件中没有，从文件系统扫描
        if (items.length === 0) {
            // 扫描assets/scenes/{category}/目录下的.obj文件
            const basePath = `assets/scenes/${category}/`;
            
            // 如果指定了子分类，根据分类和子分类扫描
            if (subcategory && subcategory !== '全部') {
                items = await this.scanSceneFiles(basePath, subcategory, category);
            } else {
                // 扫描主目录和所有子目录
                items = await this.scanSceneFiles(basePath, null, category);
                
                // 如果是memorable分类，扫描子目录（wedding、graduation、party、birthday）
                // 注意：scanSceneFiles 中的 filesToCheck 已经包含了子目录路径（如 'wedding/church_wedding.obj'）
                // 所以不需要在这里构建 subdirPath，直接使用 basePath 即可
                if (category === 'memorable') {
                    const memorableSubdirs = ['wedding', 'graduation', 'party', 'birthday'];
                    for (const subdir of memorableSubdirs) {
                        let subcatName = '';
                        if (subdir === 'wedding') subcatName = '结婚';
                        else if (subdir === 'graduation') subcatName = '毕业';
                        else if (subdir === 'party') subcatName = '聚会';
                        else if (subdir === 'birthday') subcatName = '生日';
                        
                        // 使用 basePath（assets/scenes/memorable/），scanSceneFiles 会处理子目录路径
                        const subcatItems = await this.scanSceneFiles(basePath, subcatName, category);
                        items = items.concat(subcatItems);
                    }
                }
            }
        }
        
        // 如果仍然没有找到，使用默认数据
        if (items.length === 0) {
            if (!this.sceneItems) {
                this.sceneItems = this.getDefaultSceneData();
            }
            const categoryData = this.sceneItems[category];
            if (categoryData && categoryData.items) {
                items = categoryData.items;
                if (subcategory && subcategory !== '全部') {
                    items = items.filter(item => item.subcategory === subcategory);
                }
                console.log('使用默认场景模型:', items.length, '个');
            }
        }
        
        // 渲染场景模型卡片
        items.forEach(item => {
            const itemCard = document.createElement('div');
            itemCard.className = 'item-card';
            itemCard.dataset.itemName = item.name;
            itemCard.dataset.itemFile = item.file;
            itemCard.dataset.category = category;
            itemCard.dataset.subcategory = item.subcategory;

            // 创建场景预览区域
            const previewDiv = document.createElement('div');
            previewDiv.className = 'item-preview';
            
            // 如果有截图文件，尝试加载截图
            if (item.screenshot) {
                const img = document.createElement('img');
                img.src = `assets/scenes/${category}/${item.screenshot}`;
                img.alt = item.name;
                img.onerror = () => {
                    // 如果截图加载失败，显示emoji图标
                    previewDiv.innerHTML = item.icon || '🎬';
                };
                previewDiv.appendChild(img);
            } else {
                // 没有截图文件，显示emoji图标
                previewDiv.innerHTML = item.icon || '🎬';
            }

            // 检查场景是否已加载
            const isLoaded = this.loadedScenes && this.loadedScenes.has(item.name);

            itemCard.innerHTML = `
                <div class="item-name">${item.name}</div>
                <div class="item-status ${isLoaded ? 'in-outfit' : 'not-in-outfit'}">
                    ${isLoaded ? '已加载' : '未加载'}
                </div>
                <div class="item-action ${isLoaded ? 'remove' : 'add'}" 
                     data-action="${isLoaded ? 'remove' : 'add'}"
                     title="${isLoaded ? '移除场景' : '加载场景'}">
                    ${isLoaded ? '✕' : '+'}
                </div>
            `;
            
            // 将预览区域插入到物品名称之前
            itemCard.insertBefore(previewDiv, itemCard.firstChild);

            // 添加点击事件监听器
            itemCard.addEventListener('click', async (e) => {
                // 如果点击的是操作按钮，不触发预览
                if (e.target.classList.contains('item-action')) {
                    e.stopPropagation();
                    const action = e.target.dataset.action;
                    if (action === 'add') {
                        await this.loadSceneModel(item, category);
                    } else if (action === 'remove') {
                        this.removeSceneModel(item.name);
                    }
                } else {
                    // 点击其他地方触发预览
                    await this.previewSceneModel(item, category);
                }
            });
            
            this.itemsGrid.appendChild(itemCard);
        });
    }

    /**
     * 加载指定子分类的物品
     */
    loadItemsForSubcategory(category, subcategory) {
        const genderData = this.outfitItems[this.currentGender];
        if (!genderData) return;
        
        const categoryData = genderData[category];
        if (!categoryData) return;

        this.itemsGrid.innerHTML = '';
        
        const filteredItems = categoryData.items.filter(item => item.subcategory === subcategory);
        
        filteredItems.forEach(item => {
            const itemCard = document.createElement('div');
            itemCard.className = 'item-card';
            itemCard.dataset.itemName = item.name;
            itemCard.dataset.itemFile = item.file;
            itemCard.dataset.category = category;
            itemCard.dataset.subcategory = item.subcategory;

            // 创建物品预览区域
            const previewDiv = document.createElement('div');
            previewDiv.className = 'item-preview';
            
            // 如果有截图文件，尝试加载截图
            if (item.screenshot) {
                const img = document.createElement('img');
                img.src = `assets/${this.currentGender}/${category}/${item.screenshot}`;
                img.alt = item.name;
                img.onerror = () => {
                    // 如果截图加载失败，显示emoji图标
                    previewDiv.innerHTML = item.icon;
                };
                previewDiv.appendChild(img);
            } else {
                // 没有截图文件，显示emoji图标
                previewDiv.innerHTML = item.icon;
            }

            // 检查物品是否已在当前搭配中
            const isInOutfit = this.currentOutfit.has(category) && 
                              this.currentOutfit.get(category).has(item);

            itemCard.innerHTML = `
                <div class="item-name">${item.name}</div>
                <div class="item-status ${isInOutfit ? 'in-outfit' : 'not-in-outfit'}">
                    ${isInOutfit ? '已添加' : '未添加'}
                </div>
                <div class="item-action ${isInOutfit ? 'remove' : 'add'}" 
                     data-action="${isInOutfit ? 'remove' : 'add'}"
                     title="${isInOutfit ? '移除' : '添加'}">
                    ${isInOutfit ? '✕' : '+'}
                </div>
            `;
            
            // 将预览区域插入到物品名称之前
            itemCard.insertBefore(previewDiv, itemCard.firstChild);

            // 添加点击事件监听器
            itemCard.addEventListener('click', (e) => {
                // 如果点击的是操作按钮，不触发预览
                if (e.target.classList.contains('item-action')) {
                    e.stopPropagation();
                    const action = e.target.dataset.action;
                    if (action === 'add') {
                        this.addToOutfit(item, category);
                    } else if (action === 'remove') {
                        this.removeFromOutfit(item, category);
                    }
                } else {
                    // 点击其他地方触发预览
                    this.previewOutfitItem(item, category);
                }
            });
            
            this.itemsGrid.appendChild(itemCard);
        });
    }

    /**
     * 获取场景模型文件名（支持代理模型：低质量/高质量）
     * 命名规范：
     * - 低质量模型：*_low.obj 或 *_game.obj
     * - 高质量模型：*_hi.obj
     * - 如果没有指定质量后缀，则使用原始文件名
     */
    getSceneModelFilename(baseFilename, useHighQuality = false) {
        // 移除.obj后缀和质量后缀，获取基础名称
        let baseName = baseFilename.replace(/\.(obj|OBJ)$/, '');
        baseName = baseName.replace(/_low$|_game$|_hi$/, '');
        
        if (useHighQuality) {
            // 使用高质量模型
            return `${baseName}_hi.obj`;
        } else {
            // 优先尝试低质量模型（_low或_game），如果没有则使用原始文件名
            // 注意：这里不自动添加_low后缀，因为场景模型可能只有单一文件
            // 如果原始文件名已经包含质量后缀，则使用原始文件名
            if (baseFilename.match(/_low\.obj$|_game\.obj$|_hi\.obj$/i)) {
                // 如果原始文件名已经包含质量后缀，直接使用
                return baseFilename;
            } else {
                // 否则尝试查找低质量版本
                // 先尝试_low，再尝试_game，最后使用原始文件名
                return baseFilename; // 暂时直接使用原始文件名
            }
        }
    }
    
    /**
     * 加载场景模型（支持代理模型）
     */
    async loadSceneModel(item, category, useHighQuality = false) {
        console.log('=== 加载场景模型 ===');
        console.log('场景名称:', item.name);
        console.log('场景分类:', category);
        console.log('场景文件:', item.file);
        console.log('使用高质量模型:', useHighQuality);
        
        try {
            // 检查场景是否已加载
            if (this.loadedScenes.has(item.name)) {
                console.log('场景已加载，跳过');
                this.showNotification('场景已加载', 'info');
                return;
            }
            
            // 显示加载提示
            this.showLoading(true);
            
            // 获取实际要加载的文件名（支持代理模型）
            const actualFilename = this.getSceneModelFilename(item.file, useHighQuality);
            // 如果文件路径包含子目录（如wedding/xxx.obj），直接使用；否则使用category目录
            let filePath;
            if (actualFilename.includes('/')) {
                // 文件路径已经包含子目录（如wedding/church_wedding.obj）
                filePath = `assets/scenes/${category}/${actualFilename}`;
            } else {
                // 普通文件路径
                filePath = `assets/scenes/${category}/${actualFilename}`;
            }
            const loader = new THREE.OBJLoader();
            
            const sceneObject = await new Promise((resolve, reject) => {
                loader.load(
                    filePath,
                    (object) => {
                        console.log('✅ 场景模型加载成功:', item.name);
                        resolve(object);
                    },
                    (progress) => {
                        console.log('加载进度:', progress);
                    },
                    (error) => {
                        console.error('❌ 场景模型加载失败:', error);
                        reject(error);
                    }
                );
            });
            
            // 将场景添加到场景中
            sceneObject.name = `scene_${item.name}`;
            this.scene.add(sceneObject);
            
            // 保存场景引用
            this.loadedScenes.set(item.name, sceneObject);
            
            // 更新UI
            this.loadAllItemsForCategory(category);
            this.updateCurrentModelsUI();
            
            this.showLoading(false);
            this.showNotification(`场景"${item.name}"加载成功`, 'success');
            
        } catch (error) {
            console.error('加载场景模型失败:', error);
            this.showLoading(false);
            this.showNotification(`加载场景失败: ${error.message}`, 'error');
        }
    }
    
    /**
     * 移除场景模型
     */
    removeSceneModel(sceneName) {
        console.log('=== 移除场景模型 ===');
        console.log('场景名称:', sceneName);
        
        const sceneObject = this.loadedScenes.get(sceneName);
        if (sceneObject) {
            this.scene.remove(sceneObject);
            this.loadedScenes.delete(sceneName);
            
            // 清理场景对象
            sceneObject.traverse((child) => {
                if (child.geometry) child.geometry.dispose();
                if (child.material) {
                    if (Array.isArray(child.material)) {
                        child.material.forEach(mat => mat.dispose());
                    } else {
                        child.material.dispose();
                    }
                }
            });
            
            // 更新UI
            this.loadAllItemsForCategory(this.currentCategory);
            this.updateCurrentModelsUI();
            
            this.showNotification(`场景"${sceneName}"已移除`, 'success');
        } else {
            console.warn('场景不存在:', sceneName);
        }
    }
    
    /**
     * 扫描场景文件（从文件系统自动发现）
     * @param {string} basePath - 基础路径（如 assets/scenes/realistic/）
     * @param {string} subcategory - 子分类名称（如 '室内'、'结婚'）
     * @param {string} category - 主分类名称（如 'realistic'、'memorable'）
     */
    async scanSceneFiles(basePath, subcategory, category) {
        const items = [];
        
        // 根据分类和子分类确定要扫描的文件列表
        let filesToCheck = [];
        
        // 根据主分类确定文件列表
        if (category === 'realistic') {
            if (subcategory === '室内') {
                filesToCheck = ['modern_living_room.obj', 'office.obj'];
            } else if (subcategory === '室外') {
                filesToCheck = ['beach.obj', 'park.obj'];
            } else if (subcategory === '自然') {
                filesToCheck = ['forest.obj'];
            } else if (subcategory === '城市') {
                filesToCheck = ['city_street.obj'];
            } else if (!subcategory || subcategory === '全部') {
                // 扫描所有realistic分类的文件
                filesToCheck = ['modern_living_room.obj', 'office.obj', 'beach.obj', 'park.obj', 'forest.obj', 'city_street.obj'];
            }
        } else if (category === 'movie') {
            if (subcategory === '科幻') {
                filesToCheck = ['space_station.obj'];
            } else if (subcategory === '古装') {
                filesToCheck = ['ancient_palace.obj'];
            } else if (subcategory === '现代') {
                filesToCheck = ['modern_city.obj'];
            } else if (subcategory === '西部') {
                filesToCheck = ['western_town.obj'];
            } else if (subcategory === '恐怖') {
                filesToCheck = ['horror_scene.obj'];
            } else if (!subcategory || subcategory === '全部') {
                // 扫描所有movie分类的文件
                filesToCheck = ['space_station.obj', 'ancient_palace.obj', 'modern_city.obj', 'western_town.obj', 'horror_scene.obj'];
            }
        } else if (category === 'anime') {
            if (subcategory === '校园') {
                filesToCheck = ['school_classroom.obj'];
            } else if (subcategory === '奇幻') {
                filesToCheck = ['fantasy_world.obj'];
            } else if (subcategory === '未来') {
                filesToCheck = ['future_city.obj'];
            } else if (subcategory === '魔法') {
                filesToCheck = ['magic_world.obj'];
            } else if (!subcategory || subcategory === '全部') {
                // 扫描所有anime分类的文件
                filesToCheck = ['school_classroom.obj', 'fantasy_world.obj', 'future_city.obj', 'magic_world.obj'];
            }
        } else if (category === 'memorable') {
            if (subcategory === '结婚') {
                filesToCheck = ['wedding/church_wedding.obj', 'wedding/outdoor_wedding.obj', 'wedding/hotel_wedding.obj', 'wedding/garden_wedding.obj'];
            } else if (subcategory === '毕业') {
                filesToCheck = ['graduation/graduation_hall.obj', 'graduation/campus_square.obj', 'graduation/outdoor_graduation.obj'];
            } else if (subcategory === '聚会') {
                filesToCheck = ['party/party_room.obj', 'party/outdoor_party.obj', 'party/nightclub.obj'];
            } else if (subcategory === '生日') {
                filesToCheck = ['birthday/birthday_room.obj', 'birthday/outdoor_birthday.obj', 'birthday/themed_birthday.obj'];
            } else if (subcategory === '旅行') {
                filesToCheck = ['travel_scene.obj'];
            } else if (subcategory === '节日') {
                filesToCheck = ['festival_scene.obj'];
            } else if (!subcategory || subcategory === '全部') {
                // 扫描memorable主目录和所有子目录
                filesToCheck = ['travel_scene.obj', 'festival_scene.obj'];
            }
        } else if (category === 'cat') {
            if (subcategory === '室内') {
                filesToCheck = ['cat_room.obj'];
            } else if (subcategory === '户外') {
                filesToCheck = ['cat_garden.obj'];
            } else if (subcategory === '玩具') {
                filesToCheck = ['cat_playground.obj'];
            } else if (!subcategory || subcategory === '全部') {
                filesToCheck = ['cat_room.obj', 'cat_garden.obj', 'cat_playground.obj'];
            }
        } else if (category === 'dog') {
            if (subcategory === '室内') {
                filesToCheck = ['dog_room.obj'];
            } else if (subcategory === '户外') {
                filesToCheck = ['dog_outdoor.obj'];
            } else if (subcategory === '玩具') {
                filesToCheck = ['dog_park.obj'];
            } else if (!subcategory || subcategory === '全部') {
                filesToCheck = ['dog_room.obj', 'dog_outdoor.obj', 'dog_park.obj'];
            }
        } else if (category === 'pets') {
            if (subcategory === '鸟类') {
                filesToCheck = ['bird_scene.obj'];
            } else if (subcategory === '小动物') {
                filesToCheck = ['small_animal_scene.obj'];
            } else if (subcategory === '水族') {
                filesToCheck = ['aquarium_scene.obj'];
            } else if (subcategory === '其他') {
                filesToCheck = ['other_pets_scene.obj'];
            } else if (!subcategory || subcategory === '全部') {
                filesToCheck = ['bird_scene.obj', 'small_animal_scene.obj', 'aquarium_scene.obj', 'other_pets_scene.obj'];
            }
        }
        
        // 尝试检查已知文件是否存在
        for (const filename of filesToCheck) {
            // 构建完整文件路径
            let filePath;
            if (filename.includes('/')) {
                // 文件路径已经包含子目录（如wedding/church_wedding.obj）
                filePath = `${basePath}${filename}`;
            } else {
                // 普通文件路径
                filePath = `${basePath}${filename}`;
            }
            
            try {
                const response = await fetch(filePath, { method: 'HEAD' });
                if (response.ok) {
                    // 文件存在，创建场景项
                    const baseName = filename.split('/').pop().replace('.obj', '').replace(/_/g, ' ');
                    const icon = this.getSceneIcon(filename.split('/').pop());
                    items.push({
                        name: baseName,
                        icon: icon,
                        file: filename, // 保留完整路径（包含子目录）
                        subcategory: subcategory || '全部'
                    });
                } else {
                    // 文件不存在，静默跳过（不输出错误）
                    console.debug(`文件不存在（跳过）: ${filePath}`);
                }
            } catch (e) {
                // 文件不存在或网络错误，静默跳过（不输出错误）
                console.debug(`文件检查失败（跳过）: ${filePath}`, e);
            }
        }
        
        return items;
    }
    
    /**
     * 根据文件名获取场景图标
     */
    getSceneIcon(filename) {
        const iconMap = {
            'modern_living_room': '🏠', 'office': '🏢', 'beach': '🏖️', 'park': '🌳', 'forest': '🌲', 'city_street': '🏙️',
            'space_station': '🚀', 'ancient_palace': '🏛️', 'modern_city': '🌆', 'western_town': '🤠', 'horror_scene': '👻',
            'school_classroom': '🏫', 'magic_world': '✨', 'future_city': '🔮', 'fantasy_world': '🌈',
            'church_wedding': '⛪', 'outdoor_wedding': '🌺', 'hotel_wedding': '🏨', 'garden_wedding': '🌷',
            'graduation_hall': '🎓', 'campus_square': '🏛️', 'outdoor_graduation': '🌳',
            'party_room': '🎉', 'outdoor_party': '🎊', 'nightclub': '🎵',
            'birthday_room': '🎂', 'outdoor_birthday': '🎈', 'themed_birthday': '🎁',
            'travel_scene': '✈️', 'festival_scene': '🎆', 'daily_life': '🏡', 'special_scene': '⭐',
            'cat_room': '🐱', 'cat_garden': '🌿', 'cat_playground': '🎪',
            'dog_room': '🐶', 'dog_park': '🌳', 'dog_outdoor': '🏞️',
            'bird_scene': '🐦', 'small_animal_scene': '🐰', 'aquarium_scene': '🐠', 'other_pets_scene': '🐾'
        };
        
        const baseName = filename.replace('.obj', '');
        return iconMap[baseName] || '🎬';
    }
    
    /**
     * 预览场景模型（临时加载到场景中预览，使用低质量模型）
     */
    async previewSceneModel(item, category) {
        console.log('=== 预览场景模型 ===');
        console.log('场景名称:', item.name);
        console.log('场景分类:', category);
        console.log('场景文件:', item.file);
        
        // 清理之前的预览场景模型
        this.clearPreviewSceneModels();
        
        try {
            // 显示加载提示
            this.showLoading(true);
            
            // 预览时使用低质量模型（快速加载）
            const actualFilename = this.getSceneModelFilename(item.file, false);
            // 如果文件路径包含子目录（如wedding/xxx.obj），直接使用；否则使用category目录
            let filePath;
            if (actualFilename.includes('/')) {
                // 文件路径已经包含子目录（如wedding/church_wedding.obj）
                filePath = `assets/scenes/${category}/${actualFilename}`;
            } else {
                // 普通文件路径
                filePath = `assets/scenes/${category}/${actualFilename}`;
            }
            const loader = new THREE.OBJLoader();
            
            const sceneObject = await new Promise((resolve, reject) => {
                loader.load(
                    filePath,
                    (object) => {
                        console.log('✅ 场景预览模型加载成功:', item.name);
                        resolve(object);
                    },
                    (progress) => {
                        console.log('加载进度:', progress);
                    },
                    (error) => {
                        console.error('❌ 场景预览模型加载失败:', error);
                        reject(error);
                    }
                );
            });
            
            // 标记为预览模型
            sceneObject.name = `preview_scene_${item.name}`;
            sceneObject.userData.isPreview = true;
            
            // 将预览场景添加到场景中
            this.scene.add(sceneObject);
            
            // 保存预览场景引用
            if (!this.previewScenes) {
                this.previewScenes = new Map();
            }
            this.previewScenes.set(item.name, sceneObject);
            
            // 更新UI选中状态
            document.querySelectorAll('.item-card').forEach(card => card.classList.remove('selected'));
            const currentCard = document.querySelector(`[data-item-name="${item.name}"][data-category="${category}"]`);
            if (currentCard) {
                currentCard.classList.add('selected');
            }
            
            this.showLoading(false);
            this.showNotification(`预览场景: ${item.name}`, 'success');
            
        } catch (error) {
            console.error('预览场景模型失败:', error);
            this.showLoading(false);
            this.showNotification(`预览场景失败: ${error.message}`, 'error');
        }
    }
    
    /**
     * 清理预览场景模型
     */
    clearPreviewSceneModels() {
        if (this.previewScenes) {
            this.previewScenes.forEach((sceneObject, name) => {
                this.scene.remove(sceneObject);
                // 清理场景对象
                sceneObject.traverse((child) => {
                    if (child.geometry) child.geometry.dispose();
                    if (child.material) {
                        if (Array.isArray(child.material)) {
                            child.material.forEach(mat => mat.dispose());
                        } else {
                            child.material.dispose();
                        }
                    }
                });
            });
            this.previewScenes.clear();
        }
        
        // 也清理场景中所有标记为预览的对象
        const previewObjects = [];
        this.scene.traverse((obj) => {
            if (obj.userData && obj.userData.isPreview) {
                previewObjects.push(obj);
            }
        });
        previewObjects.forEach(obj => {
            this.scene.remove(obj);
            obj.traverse((child) => {
                if (child.geometry) child.geometry.dispose();
                if (child.material) {
                    if (Array.isArray(child.material)) {
                        child.material.forEach(mat => mat.dispose());
                    } else {
                        child.material.dispose();
                    }
                }
            });
        });
    }

    /**
     * 预览时装物品（不加入搭配）
     */
    previewOutfitItem(item, category) {
        console.log('=== 预览时装物品 ===');
        console.log('物品:', item.name);
        console.log('类别:', category);
        console.log('文件:', item.file);
        
        // 清理之前的预览模型
        this.clearPreviewModels();
        
        // 加载3D模型进行预览（使用低质量模型）
        console.log('开始加载预览模型...');
        this.loadOBJModel(item.file, category, false, true); // 最后一个参数表示这是预览模式
        
        // 更新选中状态
        document.querySelectorAll('.item-card').forEach(card => card.classList.remove('selected'));
        const currentCard = document.querySelector(`[data-item-name="${item.name}"][data-category="${category}"]`);
        if (currentCard) {
            currentCard.classList.add('selected');
            console.log('预览选中状态已更新');
        }
        
        console.log('=== 预览完成 ===');
    }
    
    /**
     * 创建材质（根据PBR开关选择材质类型）
     */
    createMaterial(options = {}) {
        // 强制使用白色作为基础颜色，确保贴图颜色正确显示
        // 如果使用其他颜色（如皮肤色），会与贴图颜色相乘，导致颜色变灰
        const defaultOptions = {
            color: 0xffffff, // 强制白色，让贴图颜色正确显示
            side: options.side || THREE.DoubleSide
        };
        
        if (this.pbrEnabled) {
            // 使用PBR材质（MeshStandardMaterial）
            const material = new THREE.MeshStandardMaterial(defaultOptions);
            // 设置默认PBR参数
            material.roughness = options.roughness !== undefined ? options.roughness : 0.5;
            material.metalness = options.metalness !== undefined ? options.metalness : 0.0;
            // 确保基础颜色是白色
            material.color.setHex(0xffffff);
            // 确保材质不会变暗
            material.emissive.setHex(0x000000);
            material.emissiveIntensity = 0;
            return material;
        } else {
            // 使用传统材质（MeshPhongMaterial）
            const material = new THREE.MeshPhongMaterial(defaultOptions);
            // 确保基础颜色是白色
            material.color.setHex(0xffffff);
            // 确保材质不会变暗
            material.emissive.setHex(0x000000);
            return material;
        }
    }
    
    /**
     * 诊断材质和贴图设置
     */
    diagnoseMaterialSettings() {
        console.log('=== 材质和贴图诊断 ===');
        
        // 检查渲染器设置
        console.log('📊 渲染器设置:');
        console.log('  - outputColorSpace:', this.renderer?.outputColorSpace);
        console.log('  - toneMapping:', this.renderer?.toneMapping);
        console.log('  - toneMappingExposure:', this.renderer?.toneMappingExposure);
        
        // 检查所有模型的材质
        let meshCount = 0;
        let materialCount = 0;
        let textureCount = 0;
        const issues = [];
        
        this.scene.traverse((obj) => {
            if (obj.isMesh && obj.material) {
                meshCount++;
                const material = obj.material;
                materialCount++;
                
                console.log(`\n📦 模型 ${meshCount}: ${obj.userData.filename || obj.name || '未知'}`);
                console.log('  材质类型:', material.type);
                console.log('  基础颜色:', '#' + material.color.getHexString(), '(应该是ffffff)');
                
                // 检查基础颜色
                if (material.color.getHex() !== 0xffffff) {
                    issues.push(`模型 ${meshCount} 的基础颜色不是白色: ${material.color.getHexString()}`);
                }
                
                // 检查材质属性
                console.log('  透明度:', material.opacity);
                console.log('  自发光:', material.emissive.getHexString());
                if (material.isMeshStandardMaterial) {
                    console.log('  金属度:', material.metalness);
                    console.log('  粗糙度:', material.roughness);
                }
                
                // 检查贴图
                if (material.map) {
                    textureCount++;
                    console.log('  ✅ 颜色贴图存在');
                    console.log('     色彩空间:', material.map.colorSpace);
                    console.log('     是否更新:', material.map.needsUpdate);
                    
                    if (material.map.colorSpace !== THREE.SRGBColorSpace) {
                        issues.push(`模型 ${meshCount} 的颜色贴图色彩空间错误: ${material.map.colorSpace} (应该是SRGBColorSpace)`);
                    }
                } else {
                    issues.push(`模型 ${meshCount} 没有颜色贴图`);
                }
                
                if (material.normalMap) {
                    console.log('  ✅ 法线贴图存在');
                    console.log('     色彩空间:', material.normalMap.colorSpace);
                }
                
                if (material.roughnessMap) {
                    console.log('  ✅ 粗糙度贴图存在');
                    console.log('     色彩空间:', material.roughnessMap.colorSpace);
                }
                
                if (material.metalnessMap) {
                    console.log('  ✅ 金属度贴图存在');
                    console.log('     色彩空间:', material.metalnessMap.colorSpace);
                }
            }
        });
        
        console.log(`\n📈 统计: ${meshCount} 个模型, ${materialCount} 个材质, ${textureCount} 个颜色贴图`);
        
        if (issues.length > 0) {
            console.warn('\n⚠️ 发现的问题:');
            issues.forEach(issue => console.warn('  -', issue));
        } else {
            console.log('\n✅ 未发现问题');
        }
        
        console.log('=== 诊断完成 ===');
        
        return issues;
    }
    
    /**
     * 自动修复材质问题
     */
    fixMaterialIssues() {
        console.log('🔧 开始自动修复材质问题...');
        
        let fixedCount = 0;
        
        this.scene.traverse((obj) => {
            if (obj.isMesh && obj.material) {
                const material = obj.material;
                let fixed = false;
                
                // 修复基础颜色
                if (material.color.getHex() !== 0xffffff) {
                    material.color.setHex(0xffffff);
                    console.log(`✅ 修复模型基础颜色: ${obj.userData.filename || obj.name}`);
                    fixed = true;
                }
                
                // 修复颜色贴图色彩空间
                if (material.map) {
                    if (material.map.colorSpace !== THREE.SRGBColorSpace) {
                        if (material.map.colorSpace !== undefined) {
                            material.map.colorSpace = THREE.SRGBColorSpace;
                            material.map.needsUpdate = true;
                            console.log(`✅ 修复颜色贴图色彩空间: ${obj.userData.filename || obj.name}`);
                            fixed = true;
                        }
                    }
                }
                
                // 修复高光贴图色彩空间
                if (material.specularMap) {
                    if (material.specularMap.colorSpace !== THREE.SRGBColorSpace) {
                        if (material.specularMap.colorSpace !== undefined) {
                            material.specularMap.colorSpace = THREE.SRGBColorSpace;
                            material.specularMap.needsUpdate = true;
                            console.log(`✅ 修复高光贴图色彩空间: ${obj.userData.filename || obj.name}`);
                            fixed = true;
                        }
                    }
                }
                
                // 修复非颜色贴图色彩空间
                const nonColorMaps = [
                    { map: material.normalMap, name: '法线贴图' },
                    { map: material.roughnessMap, name: '粗糙度贴图' },
                    { map: material.metalnessMap, name: '金属度贴图' },
                    { map: material.aoMap, name: 'AO贴图' }
                ];
                
                nonColorMaps.forEach(({ map, name }) => {
                    if (map) {
                        if (map.colorSpace !== THREE.LinearSRGBColorSpace) {
                            if (map.colorSpace !== undefined) {
                                map.colorSpace = THREE.LinearSRGBColorSpace;
                                map.needsUpdate = true;
                                console.log(`✅ 修复${name}色彩空间: ${obj.userData.filename || obj.name}`);
                                fixed = true;
                            }
                        }
                    }
                });
                
                // 确保材质更新
                if (fixed) {
                    material.needsUpdate = true;
                    fixedCount++;
                }
            }
        });
        
        // 修复渲染器设置
        if (this.renderer) {
            if (this.renderer.outputColorSpace !== THREE.SRGBColorSpace) {
                if (this.renderer.outputColorSpace !== undefined) {
                    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
                    console.log('✅ 修复渲染器输出色彩空间');
                }
            }
            
            // 确保曝光值合理
            if (this.renderer.toneMappingExposure < 0.5 || this.renderer.toneMappingExposure > 2.0) {
                this.renderer.toneMappingExposure = 1.0;
                console.log('✅ 修复渲染器曝光值');
            }
        }
        
        console.log(`✅ 修复完成，共修复 ${fixedCount} 个材质`);
        this.showNotification(`已修复 ${fixedCount} 个材质问题`, 'success');
        
        // 强制重新渲染
        if (this.renderer) {
            this.renderer.render(this.scene, this.camera);
        }
    }

    /**
     * 加载所有类型的贴图（支持PBR和传统材质）
     */
    loadAllTextures(filename, category, material) {
        // 移除.obj后缀和质量后缀(_low, _game, _hi)
        let baseName = filename.replace(/\.(obj|OBJ)$/, '');
        baseName = baseName.replace(/_low$|_game$|_hi$/, '');
        
        const textureLoader = new THREE.TextureLoader();
        
        console.log('🔍 开始加载贴图文件:', baseName, '(原始文件名:', filename, ')');
        
        // 支持的贴图格式
        const formats = ['jpg', 'png', 'tga'];
        
        // 加载Diffuse贴图 (漫反射贴图)
        this.loadTextureByTypeWithCache(baseName, category, 'diffuse', formats, textureLoader, (diffuseMap) => {
            if (diffuseMap) {
                // 确保颜色贴图使用SRGB色彩空间
                if (diffuseMap.colorSpace !== undefined && diffuseMap.colorSpace !== THREE.SRGBColorSpace) {
                    diffuseMap.colorSpace = THREE.SRGBColorSpace;
                    diffuseMap.needsUpdate = true;
                    console.log('🔧 修正Diffuse贴图色彩空间为SRGB');
                }
                material.map = diffuseMap;
                // 确保材质颜色是白色
                material.color.setHex(0xffffff);
                material.needsUpdate = true;
                console.log('✅ Diffuse贴图已应用，材质颜色已设置为白色');
            }
        });
        
        // 加载法线贴图
        if (this.normalMapEnabled) {
            this.loadTextureByTypeWithCache(baseName, category, 'normal', formats, textureLoader, (normalMap) => {
                if (normalMap) {
                    // 确保非颜色贴图使用Linear色彩空间
                    if (normalMap.colorSpace !== undefined && normalMap.colorSpace !== THREE.LinearSRGBColorSpace) {
                        normalMap.colorSpace = THREE.LinearSRGBColorSpace;
                        normalMap.needsUpdate = true;
                    }
                    material.normalMap = normalMap;
                    material.normalScale = new THREE.Vector2(1, 1);
                    material.needsUpdate = true;
                    console.log('✅ 法线贴图已应用');
                }
            });
        }
        
        // 根据材质类型加载不同的贴图
        if (this.pbrEnabled && material.isMeshStandardMaterial) {
            // PBR材质：加载PBR贴图
            // 加载粗糙度贴图
            this.loadTextureByTypeWithCache(baseName, category, 'roughness', formats, textureLoader, (roughnessMap) => {
                if (roughnessMap) {
                    material.roughnessMap = roughnessMap;
                    material.roughness = 1.0; // 使用贴图时，基础粗糙度设为1.0
                    material.needsUpdate = true;
                    console.log('✅ 粗糙度贴图已应用');
                }
            });
            
            // 加载金属度贴图
            this.loadTextureByTypeWithCache(baseName, category, 'metalness', formats, textureLoader, (metalnessMap) => {
                if (metalnessMap) {
                    material.metalnessMap = metalnessMap;
                    material.metalness = 1.0; // 使用贴图时，基础金属度设为1.0
                    material.needsUpdate = true;
                    console.log('✅ 金属度贴图已应用');
                }
            });
            
            // 加载环境光遮蔽贴图
            this.loadTextureByTypeWithCache(baseName, category, 'ao', formats, textureLoader, (aoMap) => {
                if (aoMap) {
                    material.aoMap = aoMap;
                    material.aoMapIntensity = 1.0;
                    material.needsUpdate = true;
                    console.log('✅ 环境光遮蔽贴图已应用');
                }
            });
            
            // PBR材质也支持传统高光贴图作为金属度贴图的替代（向后兼容）
            this.loadTextureByTypeWithCache(baseName, category, 'specular', formats, textureLoader, (specularMap) => {
                if (specularMap && !material.metalnessMap) {
                    // 如果没有金属度贴图，使用高光贴图作为金属度贴图（灰度转换）
                    material.metalnessMap = specularMap;
                    material.metalness = 0.5; // 中等金属度
                    material.needsUpdate = true;
                    console.log('✅ 使用高光贴图作为金属度贴图（向后兼容）');
                }
            });
        } else {
            // 传统材质：加载高光贴图
            this.loadTextureByTypeWithCache(baseName, category, 'specular', formats, textureLoader, (specularMap) => {
                if (specularMap) {
                    material.specularMap = specularMap;
                    material.needsUpdate = true;
                    console.log('✅ 高光贴图已应用');
                }
            });
        }
    }

    /**
     * 根据类型加载贴图（带缓存）
     */
    loadTextureByTypeWithCache(baseName, category, type, formats, textureLoader, callback) {
        const typePatterns = {
            'diffuse': ['_d', '_D', '_diffuse', '_Diffuse', '_albedo', '_Albedo'],
            'normal': ['_n', '_N', '_normal', '_Normal'],
            'specular': ['_s', '_S', '_specular', '_Specular'],
            'roughness': ['_r', '_R', '_roughness', '_Roughness', '_rough', '_Rough'],
            'metalness': ['_m', '_M', '_metalness', '_Metalness', '_metal', '_Metal'],
            'ao': ['_ao', '_AO', '_ambient', '_Ambient', '_occlusion', '_Occlusion']
        };
        
        const patterns = typePatterns[type];
        if (!patterns) return;
        
        // 智能加载策略：只尝试最可能的文件组合
        const tryLoadTexture = (patternIndex, formatIndex) => {
            if (patternIndex >= patterns.length) {
                // 静默处理缺失的贴图，不输出日志
                callback(null);
                return;
            }
            
            if (formatIndex >= formats.length) {
                // 尝试下一个pattern
                tryLoadTexture(patternIndex + 1, 0);
                return;
            }
            
            const pattern = patterns[patternIndex];
            const format = formats[formatIndex];
            const texturePath = `assets/${this.currentGender}/${category}/${baseName}${pattern}.${format}`;
            const cacheKey = `${this.currentGender}/${category}/${baseName}${pattern}.${format}`;
            
            // 检查缓存
            if (this.textureCache.has(cacheKey)) {
                console.log(`📦 使用缓存的${type}贴图:`, texturePath);
                callback(this.textureCache.get(cacheKey));
                return;
            }
            
            // 检查是否正在加载
            if (this.loadingTextures.has(cacheKey)) {
                console.log(`⏳ ${type}贴图正在加载中，跳过重复请求:`, texturePath);
                callback(null);
                return;
            }
            
            // 只在尝试第一个最可能的组合时输出日志
            if (patternIndex === 0 && formatIndex === 0) {
                console.log(`🔍 尝试加载${type}贴图:`, texturePath);
            }
            
            // 标记为正在加载
            this.loadingTextures.add(cacheKey);
            
            textureLoader.load(
                texturePath,
                (texture) => {
                    console.log(`✅ ${type}贴图加载成功:`, texturePath);
                    
                    // 统一设置贴图属性（所有贴图类型使用相同的UV设置）
                    texture.wrapS = THREE.RepeatWrapping;
                    texture.wrapT = THREE.RepeatWrapping;
                    texture.generateMipmaps = true;
                    texture.flipY = true; // 与颜色贴图保持一致
                    
                    // 设置色彩空间：颜色贴图使用SRGB，非颜色贴图使用Linear
                    // 重要：颜色贴图必须使用SRGBColorSpace，否则会显示为灰色
                    if (type === 'diffuse' || type === 'specular') {
                        // 颜色贴图使用SRGB色彩空间（必须！）
                        if (texture.colorSpace !== undefined) {
                            texture.colorSpace = THREE.SRGBColorSpace;
                            console.log(`✅ ${type}贴图设置为SRGB色彩空间（颜色贴图）`);
                        }
                    } else {
                        // 法线、粗糙度、金属度、AO等非颜色贴图使用Linear色彩空间
                        if (texture.colorSpace !== undefined) {
                            texture.colorSpace = THREE.LinearSRGBColorSpace;
                            console.log(`✅ ${type}贴图设置为Linear色彩空间（非颜色贴图）`);
                        }
                    }
                    
                    console.log(`🔧 ${type}贴图UV设置: RepeatWrapping, flipY=true, colorSpace=${texture.colorSpace || 'default'}`);
                    
                    // 添加到缓存
                    this.textureCache.set(cacheKey, texture);
                    
                    // 移除加载标记
                    this.loadingTextures.delete(cacheKey);
                    
                    callback(texture);
                },
                undefined,
                (error) => {
                    // 静默处理加载失败，减少日志噪音
                    // 移除加载标记
                    this.loadingTextures.delete(cacheKey);
                    
                    // 尝试下一个格式
                    tryLoadTexture(patternIndex, formatIndex + 1);
                }
            );
        };
        
        // 开始尝试加载
        tryLoadTexture(0, 0);
    }

    /**
     * 根据类型加载贴图（原始方法，保留用于兼容）
     */
    loadTextureByType(baseName, category, type, formats, textureLoader, callback) {
        const typePatterns = {
            'diffuse': ['_D', '_d'],      // Diffuse贴图命名
            'normal': ['_N', '_n', '_normal'], // 法线贴图命名
            'specular': ['_S', '_s']      // 高光贴图命名
        };
        
        const patterns = typePatterns[type];
        if (!patterns) return;
        
        // 尝试加载贴图
        const tryLoadTexture = (patternIndex) => {
            if (patternIndex >= patterns.length) {
                console.log(`ℹ️ ${type}贴图不存在或加载失败`);
                callback(null);
                return;
            }
            
            const pattern = patterns[patternIndex];
            const tryFormat = (formatIndex) => {
                if (formatIndex >= formats.length) {
                    // 当前pattern的所有格式都失败了，尝试下一个pattern
                    tryLoadTexture(patternIndex + 1);
                    return;
                }
                
                const format = formats[formatIndex];
                const texturePath = `assets/${this.currentGender}/${category}/${baseName}${pattern}.${format}`;
                
                console.log(`🔍 尝试加载${type}贴图:`, texturePath);
                
                textureLoader.load(
                    texturePath,
                    (texture) => {
                        console.log(`✅ ${type}贴图加载成功:`, texturePath);
                        
                        // 统一设置贴图属性（所有贴图类型使用相同的UV设置）
                        texture.wrapS = THREE.RepeatWrapping;
                        texture.wrapT = THREE.RepeatWrapping;
                        texture.generateMipmaps = true;
                        texture.flipY = true; // 与颜色贴图保持一致
                        
                    // 设置色彩空间：颜色贴图使用SRGB，非颜色贴图使用Linear
                    // 重要：颜色贴图必须使用SRGBColorSpace，否则会显示为灰色
                    if (type === 'diffuse' || type === 'specular') {
                        // 颜色贴图使用SRGB色彩空间（必须！）
                        if (texture.colorSpace !== undefined) {
                            texture.colorSpace = THREE.SRGBColorSpace;
                            console.log(`✅ ${type}贴图设置为SRGB色彩空间: ${texturePath}`);
                        } else {
                            console.warn(`⚠️ ${type}贴图不支持colorSpace属性: ${texturePath}`);
                        }
                    } else {
                        // 法线、粗糙度、金属度、AO等非颜色贴图使用Linear色彩空间
                        if (texture.colorSpace !== undefined) {
                            texture.colorSpace = THREE.LinearSRGBColorSpace;
                            console.log(`✅ ${type}贴图设置为Linear色彩空间: ${texturePath}`);
                        }
                    }
                    
                    // 强制更新贴图
                    texture.needsUpdate = true;
                    
                    console.log(`🔧 ${type}贴图UV设置: RepeatWrapping, flipY=true, colorSpace=${texture.colorSpace || 'default'}`);
                        
                        callback(texture);
                    },
                    undefined,
                    (error) => {
                        // 当前格式失败，尝试下一个格式
                        tryFormat(formatIndex + 1);
                    }
                );
            };
            
            tryFormat(0);
        };
        
        tryLoadTexture(0);
    }

    /**
     * 加载人体模型贴图（支持多个模型文件，每个部分独立材质）
     */
    loadBaseModelTextures(modelFile, material) {
        const baseName = modelFile.replace(/\.(obj|OBJ)$/, '');
        const textureLoader = new THREE.TextureLoader();
        
        console.log(`🔍 开始加载人体模型贴图: ${baseName}`);
        
        // 支持的贴图格式（调整顺序，png优先）
        const formats = ['png', 'jpg', 'tga'];
        
        // 为每个模型部分加载专用贴图
        this.loadBaseModelTextureByTypeWithCache(baseName, 'diffuse', formats, textureLoader, (diffuseMap) => {
            if (diffuseMap) {
                material.map = diffuseMap;
                material.needsUpdate = true;
                console.log(`✅ 模型部分 ${baseName} Diffuse贴图已应用`);
            } else {
                // 如果专用贴图不存在，尝试使用基础名称的贴图
                const baseModelName = baseName.replace(/\d+$/, '').replace(/_part\d+$/, '');
                if (baseModelName !== baseName) {
                    console.log(`🔄 尝试使用基础名称贴图: ${baseModelName}`);
                    this.loadBaseModelTextureByTypeWithCache(baseModelName, 'diffuse', formats, textureLoader, (baseDiffuseMap) => {
                        if (baseDiffuseMap) {
                            material.map = baseDiffuseMap;
                            material.needsUpdate = true;
                            console.log(`✅ 模型部分 ${baseName} 使用基础贴图: ${baseModelName}`);
                        } else {
                            console.log(`⚠️ 模型部分 ${baseName} 没有找到任何贴图，使用默认材质`);
                        }
                    });
                } else {
                    console.log(`⚠️ 模型部分 ${baseName} 没有找到任何贴图，使用默认材质`);
                }
            }
        });
        
        // 加载法线贴图
        if (this.normalMapEnabled) {
            this.loadBaseModelTextureByTypeWithCache(baseName, 'normal', formats, textureLoader, (normalMap) => {
                if (normalMap) {
                    material.normalMap = normalMap;
                    material.normalScale = new THREE.Vector2(1, 1);
                    material.needsUpdate = true;
                    console.log(`✅ 模型部分 ${baseName} 法线贴图已应用`);
                } else {
                    // 如果专用法线贴图不存在，尝试使用基础名称的法线贴图
                    const baseModelName = baseName.replace(/\d+$/, '').replace(/_part\d+$/, '');
                    if (baseModelName !== baseName) {
                        console.log(`🔄 尝试使用基础名称法线贴图: ${baseModelName}`);
                        this.loadBaseModelTextureByTypeWithCache(baseModelName, 'normal', formats, textureLoader, (baseNormalMap) => {
                            if (baseNormalMap) {
                                material.normalMap = baseNormalMap;
                                material.normalScale = new THREE.Vector2(1, 1);
                                material.needsUpdate = true;
                                console.log(`✅ 模型部分 ${baseName} 使用基础法线贴图: ${baseModelName}`);
                            }
                        });
                    }
                }
            });
        }
        
        // 根据材质类型加载PBR或传统贴图
        if (this.pbrEnabled && material.isMeshStandardMaterial) {
            // PBR材质：加载PBR贴图
            this.loadBaseModelTextureByTypeWithCache(baseName, 'roughness', formats, textureLoader, (roughnessMap) => {
                if (roughnessMap) {
                    material.roughnessMap = roughnessMap;
                    material.roughness = 1.0;
                    material.needsUpdate = true;
                    console.log(`✅ 模型部分 ${baseName} 粗糙度贴图已应用`);
                }
            });
            
            this.loadBaseModelTextureByTypeWithCache(baseName, 'metalness', formats, textureLoader, (metalnessMap) => {
                if (metalnessMap) {
                    material.metalnessMap = metalnessMap;
                    material.metalness = 1.0;
                    material.needsUpdate = true;
                    console.log(`✅ 模型部分 ${baseName} 金属度贴图已应用`);
                }
            });
            
            this.loadBaseModelTextureByTypeWithCache(baseName, 'ao', formats, textureLoader, (aoMap) => {
                if (aoMap) {
                    material.aoMap = aoMap;
                    material.aoMapIntensity = 1.0;
                    material.needsUpdate = true;
                    console.log(`✅ 模型部分 ${baseName} 环境光遮蔽贴图已应用`);
                }
            });
        }
    }

    /**
     * 根据类型加载人体模型贴图（带缓存，支持多个模型文件）
     */
    loadBaseModelTextureByTypeWithCache(baseName, type, formats, textureLoader, callback) {
        const typePatterns = {
            'diffuse': ['_d', '_D', '_diffuse', '_Diffuse', '_albedo', '_Albedo'],
            'normal': ['_n', '_N', '_normal', '_Normal'],
            'specular': ['_s', '_S', '_specular', '_Specular'],
            'roughness': ['_r', '_R', '_roughness', '_Roughness', '_rough', '_Rough'],
            'metalness': ['_m', '_M', '_metalness', '_Metalness', '_metal', '_Metal'],
            'ao': ['_ao', '_AO', '_ambient', '_Ambient', '_occlusion', '_Occlusion']
        };
        
        const patterns = typePatterns[type];
        if (!patterns) return;
        
        // 尝试多种贴图命名模式
        const tryLoadTexture = (patternIndex) => {
            if (patternIndex >= patterns.length) {
                // 尝试使用基础名称（不带数字后缀）的贴图
                const baseModelName = baseName.replace(/\d+$/, '').replace(/_part\d+$/, '');
                if (baseModelName !== baseName) {
                    console.log(`🔄 尝试使用基础名称贴图: ${baseModelName}`);
                    this.loadBaseModelTextureByTypeWithCache(baseModelName, type, formats, textureLoader, callback);
                } else {
                    callback(null);
                }
                return;
            }
            
            const pattern = patterns[patternIndex];
            const tryFormat = (formatIndex) => {
                if (formatIndex >= formats.length) {
                    tryLoadTexture(patternIndex + 1);
                    return;
                }
                
                const format = formats[formatIndex];
                const texturePath = `assets/BaseModel/${baseName}${pattern}.${format}`;
                
                // 检查缓存
                const cacheKey = `BaseModel/${baseName}${pattern}.${format}`;
                if (this.textureCache.has(cacheKey)) {
                    console.log(`📦 使用缓存的人体模型${type}贴图:`, texturePath);
                    callback(this.textureCache.get(cacheKey));
                    return;
                }
                
                // 检查是否正在加载
                if (this.loadingTextures.has(cacheKey)) {
                    console.log(`⏳ 人体模型${type}贴图正在加载中，跳过重复请求:`, texturePath);
                    callback(null);
                    return;
                }
                
                console.log(`🔍 尝试加载人体模型${type}贴图:`, texturePath);
                
                // 标记为正在加载
                this.loadingTextures.add(cacheKey);
                
                textureLoader.load(
                    texturePath,
                    (texture) => {
                        console.log(`✅ 人体模型${type}贴图加载成功:`, texturePath);
                        
                        // 统一设置贴图属性
                        texture.wrapS = THREE.RepeatWrapping;
                        texture.wrapT = THREE.RepeatWrapping;
                        texture.generateMipmaps = true;
                        texture.flipY = true;
                        
                        // 设置色彩空间：颜色贴图使用SRGB，非颜色贴图使用Linear
                        if (type === 'diffuse' || type === 'specular') {
                            // 颜色贴图使用SRGB色彩空间
                            if (texture.colorSpace !== undefined) {
                                texture.colorSpace = THREE.SRGBColorSpace;
                            }
                        } else {
                            // 法线、粗糙度、金属度、AO等非颜色贴图使用Linear色彩空间
                            if (texture.colorSpace !== undefined) {
                                texture.colorSpace = THREE.LinearSRGBColorSpace;
                            }
                        }
                        
                        console.log(`🔧 人体模型${type}贴图UV设置: RepeatWrapping, flipY=true, colorSpace=${texture.colorSpace || 'default'}`);
                        
                        // 缓存贴图
                        this.textureCache.set(cacheKey, texture);
                        
                        // 移除加载标记
                        this.loadingTextures.delete(cacheKey);
                        
                        callback(texture);
                    },
                    undefined,
                    (error) => {
                        console.log(`❌ 人体模型${type}贴图加载失败:`, texturePath);
                        
                        // 移除加载标记
                        this.loadingTextures.delete(cacheKey);
                        
                        // 尝试下一个格式
                        tryFormat(formatIndex + 1);
                    }
                );
            };
            
            tryFormat(0);
        };
        
        tryLoadTexture(0);
    }

    /**
     * 根据类型加载人体模型贴图（原始方法，保留用于兼容）
     */
    loadBaseModelTextureByType(baseName, type, formats, textureLoader, callback) {
        const typePatterns = {
            'diffuse': ['_D', '_d'],
            'normal': ['_N', '_n', '_normal'],
            'specular': ['_S', '_s']
        };
        
        const patterns = typePatterns[type];
        if (!patterns) return;
        
        const tryLoadTexture = (patternIndex) => {
            if (patternIndex >= patterns.length) {
                // 静默处理缺失的人体模型贴图，不输出日志
                callback(null);
                return;
            }
            
            const pattern = patterns[patternIndex];
            const tryFormat = (formatIndex) => {
                if (formatIndex >= formats.length) {
                    tryLoadTexture(patternIndex + 1);
                    return;
                }
                
                const format = formats[formatIndex];
                const texturePath = `assets/BaseModel/${baseName}${pattern}.${format}`;
                
                console.log(`🔍 尝试加载人体模型${type}贴图:`, texturePath);
                
                textureLoader.load(
                    texturePath,
                    (texture) => {
                        console.log(`✅ 人体模型${type}贴图加载成功:`, texturePath);
                        
                        // 统一设置贴图属性（所有贴图类型使用相同的UV设置）
                        texture.wrapS = THREE.RepeatWrapping;
                        texture.wrapT = THREE.RepeatWrapping;
                        texture.generateMipmaps = true;
                        texture.flipY = true; // 与颜色贴图保持一致
                        
                        // 设置色彩空间：颜色贴图使用SRGB，非颜色贴图使用Linear
                        if (type === 'diffuse' || type === 'specular') {
                            // 颜色贴图使用SRGB色彩空间
                            if (texture.colorSpace !== undefined) {
                                texture.colorSpace = THREE.SRGBColorSpace;
                            }
                        } else {
                            // 法线、粗糙度、金属度、AO等非颜色贴图使用Linear色彩空间
                            if (texture.colorSpace !== undefined) {
                                texture.colorSpace = THREE.LinearSRGBColorSpace;
                            }
                        }
                        
                        console.log(`🔧 人体模型${type}贴图UV设置: RepeatWrapping, flipY=true, colorSpace=${texture.colorSpace || 'default'}`);
                        callback(texture);
                    },
                    undefined,
                    (error) => {
                        console.log(`❌ 人体模型${type}贴图加载失败:`, texturePath);
                        tryFormat(formatIndex + 1);
                    }
                );
            };
            tryFormat(0);
        };
        tryLoadTexture(0);
    }

    /**
     * 切换法线贴图开关
     */
    toggleNormalMap() {
        this.normalMapEnabled = !this.normalMapEnabled;
        console.log(`🔧 法线贴图功能已${this.normalMapEnabled ? '启用' : '禁用'}`);
        
        // 重新加载所有贴图（包括法线贴图）
        this.reloadAllTextures();
        
        // 显示通知
        this.showNotification(
            `法线贴图效果已${this.normalMapEnabled ? '启用' : '禁用'}`, 
            this.normalMapEnabled ? 'success' : 'info'
        );
    }

    /**
     * 清理贴图缓存
     */
    clearTextureCache() {
        console.log('🧹 清理贴图缓存...');
        const cacheSize = this.textureCache.size;
        
        // 清理缓存中的贴图
        this.textureCache.forEach((texture, key) => {
            if (texture && texture.dispose) {
                texture.dispose();
            }
        });
        
        this.textureCache.clear();
        this.loadingTextures.clear();
        
        console.log(`✅ 已清理 ${cacheSize} 个贴图缓存`);
    }

    /**
     * 更新所有模型的法线贴图状态
     */
    updateAllMaterialsNormalMap() {
        console.log('🔄 更新所有模型的法线贴图状态...');
        this.scene.traverse((child) => {
            if (child.isMesh && child.material) {
                if (this.normalMapEnabled) {
                    // 启用法线贴图 - 重新加载贴图
                    if (child.userData.filename && child.userData.category) {
                        this.loadAllTextures(child.userData.filename, child.userData.category, child.material);
                    }
                } else {
                    // 禁用法线贴图
                    child.material.normalMap = null;
                    child.material.needsUpdate = true;
                    console.log('🚫 法线贴图已禁用');
                }
            }
        });
        console.log('✅ 法线贴图状态更新完成');
    }

    /**
     * 重新加载所有模型的贴图
     */
    reloadAllTextures() {
        console.log('🔄 重新加载所有模型贴图...');
        this.scene.traverse((child) => {
            if (child.isMesh && child.material && child.userData.filename && child.userData.category) {
                // 根据类别选择不同的贴图加载方法
                if (child.userData.category === 'BaseModel') {
                    // 人体模型贴图加载
                    this.loadBaseModelTextures(child.userData.filename, child.material);
                } else {
                    // 服装模型贴图加载
                    this.loadAllTextures(child.userData.filename, child.userData.category, child.material);
                }
            }
        });
    }

    /**
     * 清理预览模型
     */
    clearPreviewModels() {
        console.log('=== 清理预览模型 ===');
        
        const previewModels = [];
        this.scene.traverse((child) => {
            if (child.userData.isPreview) {
                previewModels.push(child);
            }
        });
        
        previewModels.forEach(model => {
            this.scene.remove(model);
            console.log('已移除预览模型:', model.userData.category);
        });
        
        console.log(`共清理了 ${previewModels.length} 个预览模型`);
        console.log('=== 预览模型清理完成 ===');
    }
    
    /**
     * 添加物品到当前搭配
     */
    addToOutfit(item, category) {
        try {
            console.log('=== 添加物品到搭配 ===');
            console.log('物品:', item.name);
            console.log('类别:', category);
            
            // 确保类别存在Set
            if (!this.currentOutfit.has(category)) {
                this.currentOutfit.set(category, new Set());
            }
            
            // 添加物品到Set中
            this.currentOutfit.get(category).add(item);
            console.log('当前搭配已更新:', Array.from(this.currentOutfit.entries()).map(([cat, items]) => [cat, Array.from(items).map(i => i.name)]));
            
            // 更新UI
            this.updateCurrentOutfitUI(category);
            console.log('UI已更新');
            
            // 加载3D模型到场景（添加错误处理）
            console.log('开始加载搭配模型...');
            try {
                this.loadOBJModel(item.file, category);
                console.log('模型加载成功');
            } catch (modelError) {
                console.error('模型加载失败:', modelError);
                // 即使模型加载失败，物品仍然添加到搭配中
            }
            
            // 更新物品卡片的操作按钮
            this.updateItemActionButtons(category);
            
            console.log('=== 添加完成 ===');
            
        } catch (error) {
            console.error('添加物品到搭配时出错:', error);
            // 显示错误通知，但不阻止其他物品的添加
            this.showNotification(`添加物品 ${item.name} 时出错`, 'error');
        }
    }
    
    /**
     * 从当前搭配中移除物品
     */
    removeFromOutfit(item, category) {
        console.log('=== 从搭配中移除物品 ===');
        console.log('物品:', item.name);
        console.log('类别:', category);
        
        // 从Set中移除物品
        if (this.currentOutfit.has(category)) {
            this.currentOutfit.get(category).delete(item);
            
            // 如果Set为空，删除整个类别
            if (this.currentOutfit.get(category).size === 0) {
                this.currentOutfit.delete(category);
            }
        }
        
        console.log('当前搭配已更新:', Array.from(this.currentOutfit.entries()).map(([cat, items]) => [cat, Array.from(items).map(i => i.name)]));
        
        // 更新UI
        this.updateCurrentOutfitUI(category);
        console.log('UI已更新');
        
        // 从场景中移除模型
        this.removeOBJModel(category, item);
        
        // 更新物品卡片的操作按钮
        this.updateItemActionButtons(category);
        
        console.log('=== 移除完成 ===');
    }

    /**
     * 更新当前场景模型列表UI
     */
    updateCurrentModelsUI() {
        const outfitItemsContainer = document.getElementById('outfitItems');
        const emptyMessage = document.getElementById('emptyModelsMessage');
        
        if (!outfitItemsContainer) return;
        
        // 收集所有已加载的模型
        const models = [];
        
        // 用户加载的基础模型
        if (this.baseModel) {
            const modelName = this.userSelectedModelFiles && this.userSelectedModelFiles.length > 0
                ? this.userSelectedModelFiles[0].name.replace(/\.obj$/i, '')
                : '人体模型';
            models.push({
                name: modelName,
                type: 'user',
                object: this.baseModel
            });
        }
        
        // 已加载的场景模型
        this.loadedScenes.forEach((sceneObject, sceneName) => {
            models.push({
                name: sceneName,
                type: 'scene',
                object: sceneObject
            });
        });
        
        // 清空容器
        outfitItemsContainer.innerHTML = '';
        
        if (models.length === 0) {
            // 显示空状态
            outfitItemsContainer.innerHTML = `
                <div class="empty-models-message" id="emptyModelsMessage">
                    <p>暂无加载的模型</p>
                    <p class="hint">点击"加载人体模型"或选择场景模型来添加</p>
                </div>
            `;
        } else {
            // 显示模型列表
            models.forEach((model, index) => {
                const modelItem = document.createElement('div');
                modelItem.className = 'model-item';
                modelItem.dataset.modelIndex = index;
                modelItem.dataset.modelType = model.type;
                modelItem.dataset.modelName = model.name;
                
                const typeLabel = model.type === 'user' ? '用户模型' : '场景模型';
                const typeIcon = model.type === 'user' ? '👤' : '🏞️';
                
                modelItem.innerHTML = `
                    <div class="model-item-header">
                        <span class="model-type-icon">${typeIcon}</span>
                        <span class="model-type-label">${typeLabel}</span>
                    </div>
                    <div class="model-item-name">${model.name}</div>
                    <button class="remove-model-btn" title="移除模型">×</button>
                `;
                
                // 绑定删除按钮事件
                const removeBtn = modelItem.querySelector('.remove-model-btn');
                removeBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.removeModelFromScene(model);
                });
                
                outfitItemsContainer.appendChild(modelItem);
            });
        }
    }
    
    /**
     * 从场景中移除模型
     */
    removeModelFromScene(model) {
        if (model.type === 'user' && this.baseModel) {
            // 移除用户模型
            this.scene.remove(this.baseModel);
            this.baseModel = null;
            this.userSelectedModelFiles = null;
            this.userSelectedTextureFiles = null;
            this.showNotification('用户模型已移除', 'info');
        } else if (model.type === 'scene') {
            // 移除场景模型
            this.removeSceneModel(model.name);
        }
        
        // 更新UI
        this.updateCurrentModelsUI();
    }
    
    /**
     * 移除当前搭配UI
     */
    removeCurrentOutfitUI(category) {
        console.log('=== 移除当前搭配UI ===');
        console.log('类别:', category);
        
        const outfitItem = document.querySelector(`.outfit-item[data-category="${category}"]`);
        console.log('找到的搭配项元素:', outfitItem);
        
        if (!outfitItem) {
            console.error('未找到搭配项元素');
            return;
        }
        
        const itemName = outfitItem.querySelector('.item-name');
        const removeBtn = outfitItem.querySelector('.remove-item');
        
        if (itemName) {
            itemName.textContent = '无';
            console.log('物品名称已重置为: 无');
        }
        
        outfitItem.classList.remove('has-item');
        console.log('has-item类已移除');
        
        if (removeBtn) {
            removeBtn.style.display = 'none';
            console.log('移除按钮已隐藏');
        }
        
        console.log('=== UI移除完成 ===');
    }
    
    /**
     * 更新物品卡片的操作按钮和状态指示器
     */
    updateItemActionButtons(category) {
        console.log('=== 更新物品操作按钮和状态 ===');
        console.log('类别:', category);
        
        // 获取当前类别的所有物品卡片
        const itemCards = document.querySelectorAll(`[data-category="${category}"]`);
        
        itemCards.forEach(card => {
            const itemName = card.dataset.itemName;
            const actionBtn = card.querySelector('.item-action');
            const statusDiv = card.querySelector('.item-status');
            
            const isInOutfit = this.currentOutfit.has(category) && 
                              Array.from(this.currentOutfit.get(category)).some(item => item.name === itemName);
            
            // 更新操作按钮
            if (actionBtn) {
                if (isInOutfit) {
                    actionBtn.className = 'item-action remove';
                    actionBtn.dataset.action = 'remove';
                    actionBtn.title = '移除';
                    actionBtn.textContent = '✕';
                } else {
                    actionBtn.className = 'item-action add';
                    actionBtn.dataset.action = 'add';
                    actionBtn.title = '添加';
                    actionBtn.textContent = '+';
                }
            }
            
            // 更新状态指示器
            if (statusDiv) {
                if (isInOutfit) {
                    statusDiv.className = 'item-status in-outfit';
                    statusDiv.textContent = '已添加';
                } else {
                    statusDiv.className = 'item-status not-in-outfit';
                    statusDiv.textContent = '未添加';
                }
            }
            
            console.log(`物品 ${itemName} 状态已更新: ${isInOutfit ? '已添加' : '未添加'}`);
        });
        
        console.log('=== 操作按钮和状态更新完成 ===');
    }
    
    /**
     * 从场景中移除OBJ模型
     */
    removeOBJModel(category, item) {
        console.log('=== 移除OBJ模型 ===');
        console.log('类别:', category);
        console.log('物品:', item ? item.name : '全部');
        
        if (item) {
            // 移除特定物品的模型
            const modelKey = `${category}_${item.name}`;
            if (this.loadedModels.has(modelKey)) {
                const model = this.loadedModels.get(modelKey);
                this.scene.remove(model);
                this.loadedModels.delete(modelKey);
                console.log(`已从场景中移除 ${category} 类别的 ${item.name} 模型`);
            } else {
                console.log(`${category} 类别的 ${item.name} 模型未找到`);
            }
        } else {
            // 移除整个类别的所有模型
            const keysToRemove = [];
            this.loadedModels.forEach((model, key) => {
                if (key.startsWith(category + '_')) {
                    this.scene.remove(model);
                    keysToRemove.push(key);
                }
            });
            
            keysToRemove.forEach(key => {
                this.loadedModels.delete(key);
            });
            
            console.log(`已从场景中移除 ${category} 类别的 ${keysToRemove.length} 个模型`);
        }
        
        console.log('=== 模型移除完成 ===');
    }

    /**
     * 移除搭配物品
     */
    removeOutfitItem(category) {
        this.currentOutfit.delete(category);
        
        // 更新UI
        const outfitItem = document.querySelector(`[data-category="${category}"] .outfit-item`);
        const itemName = outfitItem.querySelector('.item-name');

        itemName.textContent = '无';
        outfitItem.classList.remove('has-item');

        // 从场景中移除模型
        if (this.loadedModels.has(category)) {
            const model = this.loadedModels.get(category);
            this.scene.remove(model);
            this.loadedModels.delete(category);
        }

        // 清除选中状态
        document.querySelectorAll('.item-card').forEach(card => card.classList.remove('selected'));
    }

    /**
     * 加载OBJ模型
     */
    loadOBJModel(filename, category, useHighQuality = false, isPreview = false) {
        this.showLoading(true);
        
        // 构建完整的文件路径
        const modelPath = `assets/${this.currentGender}/${category}/${filename}`;
        
        // 创建OBJ加载器
        const loader = new THREE.OBJLoader();
        
        // 加载真实的OBJ文件
        loader.load(
            modelPath,
            (object) => {
                // 加载成功
                console.log('✓ 模型加载成功:', filename);
                
                // 设置材质（支持多种贴图类型）
                object.traverse((child) => {
                    if (child.isMesh) {
                        // 检查UV坐标是否存在（只检查，不修改）
                        if (child.geometry.attributes.uv === undefined) {
                            console.warn('⚠️ 模型缺少UV坐标:', filename);
                        } else {
                            console.log('✅ 模型UV坐标正常:', filename, 'UV数量:', child.geometry.attributes.uv.count);
                        }
                        
                        // 创建材质（支持PBR）
                        const material = this.createMaterial({ 
                            color: 0xffffff, // 使用白色作为基础颜色，让贴图显示真实颜色
                            side: THREE.DoubleSide
                        });
                        
                        // 保存模型信息到userData，用于后续重新加载贴图
                        child.userData.filename = filename;
                        child.userData.category = category;
                        
                        // 加载所有类型的贴图
                        this.loadAllTextures(filename, category, material);
                        
                        // 确保材质颜色是白色，让贴图正确显示
                        material.color.setHex(0xffffff);
                        
                        child.material = material;
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });
                
                // 根据类别设置位置和大小
                this.positionModelForCategory(object, category);
                
                // 如果不是预览模式，移除旧的模型并添加到场景
                if (!isPreview) {
                    // 生成唯一的模型键
                    const modelKey = `${category}_${filename.replace('.obj', '')}`;
                    
                    // 移除旧的模型（如果存在）
                    if (this.loadedModels.has(modelKey)) {
                        this.scene.remove(this.loadedModels.get(modelKey));
                    }
                    
                    // 添加新模型
                    this.scene.add(object);
                    this.loadedModels.set(modelKey, object);
                    console.log('模型已添加到场景，键:', modelKey);
                } else {
                    // 预览模式：只添加临时预览模型，不保存到loadedModels
                    this.scene.add(object);
                    console.log('预览模型已添加到场景');
                    
                    // 设置预览模型的特殊标识
                    object.userData.isPreview = true;
                    object.userData.category = category;
                }
                
                this.showLoading(false);
            },
            (xhr) => {
                // 加载进度
                const percentComplete = xhr.loaded / xhr.total * 100;
                console.log(`加载进度: ${percentComplete.toFixed(1)}%`);
            },
            (error) => {
                // 加载失败，使用占位符
                console.error('加载模型失败:', modelPath, error);
                console.log('使用占位符几何体');
                
                try {
                    // 创建占位符几何体
                const geometry = this.createPlaceholderGeometry(category);
                const material = new THREE.MeshLambertMaterial({ 
                    color: this.getRandomColor(),
                    transparent: true,
                    opacity: 0.8
                });
                
                const model = new THREE.Mesh(geometry, material);
                this.positionModelForCategory(model, category);
                
                if (this.loadedModels.has(category)) {
                    this.scene.remove(this.loadedModels.get(category));
                }
                
                this.scene.add(model);
                this.loadedModels.set(category, model);
                } catch (err) {
                    console.error('创建占位符失败:', err);
                }
                
                this.showLoading(false);
            }
        );
    }

    /**
     * 创建占位符几何体
     */
    createPlaceholderGeometry(category) {
        switch (category) {
            case 'head':
                return new THREE.CylinderGeometry(0.35, 0.4, 0.3, 16);
            case 'neck':
                return new THREE.CylinderGeometry(0.15, 0.18, 0.4, 16);
            case 'torso':
                return new THREE.BoxGeometry(0.8, 1.2, 0.4);
            case 'gloves':
                return new THREE.CylinderGeometry(0.1, 0.12, 0.6, 16);
            case 'waist':
                return new THREE.CylinderGeometry(0.3, 0.35, 0.3, 16);
            case 'legs':
                return new THREE.BoxGeometry(0.6, 1.4, 0.3);
            case 'feet':
                return new THREE.BoxGeometry(0.4, 0.3, 0.8);
            case 'accessories':
                return new THREE.SphereGeometry(0.1, 8, 8);
            default:
                return new THREE.BoxGeometry(0.5, 0.5, 0.5);
        }
    }

    /**
     * 根据类别定位模型
     */
    positionModelForCategory(model, category) {
        model.position.set(0, 0, 0);
        model.scale.set(1, 1, 1);
    }

    /**
     * 获取随机颜色
     */
    getRandomColor() {
        const colors = [0xff6b6b, 0x4ecdc4, 0x45b7d1, 0x96ceb4, 0xfeca57, 0xff9ff3, 0x54a0ff];
        return colors[Math.floor(Math.random() * colors.length)];
    }

    /**
     * 显示/隐藏加载指示器
     */
    showLoading(show) {
        if (show) {
            this.loadingIndicator.classList.remove('hidden');
        } else {
            this.loadingIndicator.classList.add('hidden');
        }
    }

    /**
     * 重置相机视角（使用保存的默认设置）
     */
    resetCamera() {
        this.camera.position.set(
            this.defaultCameraSettings.position.x,
            this.defaultCameraSettings.position.y,
            this.defaultCameraSettings.position.z
        );
        this.controls.target.set(
            this.defaultCameraSettings.target.x,
            this.defaultCameraSettings.target.y,
            this.defaultCameraSettings.target.z
        );
        this.controls.update();
    }

    /**
     * 切换线框模式
     */
    toggleWireframe() {
        this.isWireframe = !this.isWireframe;
        this.scene.traverse((child) => {
            if (child.isMesh) {
                child.material.wireframe = this.isWireframe;
            }
        });
    }

    /**
     * 切换光照模式
     */
    toggleLighting() {
        if (this.lightingMode === 'default') {
            this.lightingMode = 'dark';
            this.scene.background = new THREE.Color(0x1a1a1a);
            // 暗模式：降低所有光源强度
            if (this.keyLight) this.keyLight.intensity = 0.6;
            if (this.ambientLight) this.ambientLight.intensity = 0.2;
            if (this.hemisphereLight) {
                this.hemisphereLight.intensity = 0.3;
                this.hemisphereLight.groundColor.setHex(0x222222);
            }
            if (this.fillLight1) this.fillLight1.intensity = 0.25;
            if (this.fillLight2) this.fillLight2.intensity = 0.2;
            if (this.backLight) this.backLight.intensity = 0.15;
            if (this.topLight) this.topLight.intensity = 0.15;
        } else {
            this.lightingMode = 'default';
            this.scene.background = new THREE.Color(0xf0f0f0);
            // 亮模式：恢复所有光源强度
            if (this.keyLight) this.keyLight.intensity = 1.2;
            if (this.ambientLight) this.ambientLight.intensity = 0.4;
            if (this.hemisphereLight) {
                this.hemisphereLight.intensity = 0.6;
                this.hemisphereLight.groundColor.setHex(0x444444);
            }
            if (this.fillLight1) this.fillLight1.intensity = 0.5;
            if (this.fillLight2) this.fillLight2.intensity = 0.4;
            if (this.backLight) this.backLight.intensity = 0.3;
            if (this.topLight) this.topLight.intensity = 0.3;
        }
    }


    /**
     * 保存当前搭配
     */
    saveCurrentOutfit() {
        console.log('🔄 开始保存当前搭配...');
        console.log('当前搭配数据:', this.currentOutfit);
        
        // 正确序列化搭配数据
        const items = [];
        this.currentOutfit.forEach((itemSet, category) => {
            if (itemSet && itemSet.size > 0) {
                const categoryItems = Array.from(itemSet).map(item => ({
                    name: item.name,
                    file: item.file,
                    lowModel: item.lowModel,
                    highModel: item.highModel,
                    screenshot: item.screenshot,
                    diffuseMap: item.diffuseMap,
                    normalMap: item.normalMap,
                    specularMap: item.specularMap,
                    subcategory: item.subcategory,
                    hasLowQuality: item.hasLowQuality,
                    hasHighQuality: item.hasHighQuality,
                    hasDiffuseMap: item.hasDiffuseMap,
                    hasNormalMap: item.hasNormalMap,
                    hasSpecularMap: item.hasSpecularMap,
                    icon: item.icon
                }));
                items.push([category, categoryItems]);
            }
        });
        
        const outfitData = {
            items: items,
            timestamp: new Date().toISOString()
        };
        
        console.log('保存的数据结构:', outfitData);
        
        const dataStr = JSON.stringify(outfitData, null, 2);
        const dataBlob = new Blob([dataStr], { type: 'application/json' });
        
        // 使用程序路径作为默认保存位置
        const fileName = `outfit_${Date.now()}.json`;
        this.downloadFile(dataBlob, fileName);
        
        this.lastSaveTime = new Date();
        this.showNotification(`组合已保存到程序目录 (${items.length} 个类别)`, 'success');
        console.log('✅ 搭配保存完成');
    }

    /**
     * 通用下载文件方法
     */
    downloadFile(dataBlob, fileName) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(dataBlob);
        link.download = fileName;
        link.style.display = 'none';
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        // 清理URL对象
        URL.revokeObjectURL(link.href);
    }

    /**
     * 导入组合
     */
    importOutfit() {
        console.log('🔄 开始导入组合...');
        
        // 创建文件输入元素
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.style.display = 'none';
        
        input.addEventListener('change', (event) => {
            const file = event.target.files[0];
            if (!file) {
                console.log('❌ 未选择文件');
                return;
            }
            
            console.log('📁 选择的文件:', file.name, '大小:', file.size, 'bytes');
            
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    console.log('📖 文件读取成功，开始解析JSON...');
                    const outfitData = JSON.parse(e.target.result);
                    console.log('✅ JSON解析成功，数据:', outfitData);
                    
                    this.loadOutfitFromData(outfitData);
                    this.showNotification('组合导入成功', 'success');
                } catch (error) {
                    console.error('❌ 导入组合失败:', error);
                    this.showNotification('导入组合失败：文件格式错误', 'error');
                }
            };
            
            reader.onerror = (error) => {
                console.error('❌ 文件读取失败:', error);
                this.showNotification('文件读取失败', 'error');
            };
            
            reader.readAsText(file);
        });
        
        // 触发文件选择（默认从程序目录选择）
        document.body.appendChild(input);
        input.click();
        document.body.removeChild(input);
        
        console.log('📂 文件选择对话框已打开');
    }

    /**
     * 从数据加载组合
     */
    loadOutfitFromData(outfitData) {
        try {
            console.log('🔄 开始加载组合数据...');
            
            // 验证数据格式
            if (!outfitData.items || !Array.isArray(outfitData.items)) {
                throw new Error('无效的组合数据格式');
            }
            
            console.log(`✅ 数据验证通过，包含 ${outfitData.items.length} 个类别`);
            
            // 清空当前搭配
            this.resetOutfit();
            console.log('🧹 当前搭配已清空');
            
            // 加载组合中的物品
            let successCount = 0;
            let failCount = 0;
            
            outfitData.items.forEach(([category, items]) => {
                if (!Array.isArray(items)) {
                    console.log(`⚠️ 跳过无效类别: ${category}`);
                    failCount++;
                    return;
                }
                
                console.log(`📦 处理类别: ${category}, 物品数量: ${items.length}`);
                
                items.forEach(item => {
                    if (item && item.name && item.file) {
                        // 检查物品是否在当前资源库中存在
                        if (this.isItemAvailable(item, category)) {
                            console.log(`➕ 添加物品: ${item.name} 到类别: ${category}`);
                            this.addToOutfit(item, category);
                            successCount++;
                        } else {
                            console.log(`⚠️ 物品不存在于当前资源库: ${item.name} (${category})`);
                            failCount++;
                        }
                    } else {
                        console.log(`⚠️ 跳过无效物品:`, item);
                        failCount++;
                    }
                });
            });
            
            console.log(`📊 导入统计: 成功 ${successCount} 个, 失败 ${failCount} 个`);
            
            // 显示导入结果
            if (successCount > 0) {
                this.showNotification(`导入完成: 成功 ${successCount} 个物品`, 'success');
            } else {
                this.showNotification('导入完成: 没有找到可用的物品', 'warning');
            }
            
            console.log('✅ 组合加载完成');
            
        } catch (error) {
            console.error('❌ 加载组合失败:', error);
            throw error;
        }
    }

    /**
     * 检查物品是否在当前资源库中存在
     */
    isItemAvailable(item, category) {
        try {
            console.log('🔍 检查物品可用性:', item.name, '类别:', category);
            console.log('当前性别:', this.currentGender);
            console.log('outfitItems结构:', this.outfitItems);
            
            // 检查性别是否存在
            if (!this.outfitItems[this.currentGender]) {
                console.log('❌ 性别不存在:', this.currentGender);
                return false;
            }
            
            // 检查类别是否存在
            if (!this.outfitItems[this.currentGender][category]) {
                console.log('❌ 类别不存在:', category);
                return false;
            }
            
            const categoryData = this.outfitItems[this.currentGender][category];
            if (!categoryData || !categoryData.items) {
                console.log('❌ 类别数据无效:', categoryData);
                return false;
            }
            
            // 检查物品是否存在
            const availableItems = categoryData.items;
            console.log('可用物品列表:', availableItems.map(i => ({name: i.name, file: i.file})));
            
            const foundItem = availableItems.find(availableItem => 
                availableItem.name === item.name && 
                availableItem.file === item.file
            );
            
            console.log('查找结果:', foundItem ? '找到' : '未找到');
            return !!foundItem;
            
        } catch (error) {
            console.error('检查物品可用性时出错:', error);
            return false;
        }
    }

    /**
     * 启动自动保存
     */
    startAutoSave() {
        if (!this.autoSaveEnabled) return;
        
        // 清除现有的自动保存定时器
        if (this.autoSaveInterval) {
            clearInterval(this.autoSaveInterval);
        }
        
        // 设置每5分钟自动保存
        this.autoSaveInterval = setInterval(() => {
            this.autoSave();
        }, 300000); // 300秒 = 5分钟
        
        console.log('🔄 自动保存已启动，间隔：5分钟');
    }

    /**
     * 停止自动保存
     */
    stopAutoSave() {
        if (this.autoSaveInterval) {
            clearInterval(this.autoSaveInterval);
            this.autoSaveInterval = null;
        }
        console.log('⏹️ 自动保存已停止');
    }

    /**
     * 自动保存（同时保存到程序目录和localStorage）
     */
    autoSave() {
        try {
            // 检查是否有搭配需要保存
            if (this.currentOutfit.size === 0) {
                return; // 没有搭配，跳过保存
            }
            
            // 使用与手动保存相同的数据序列化逻辑
            const items = [];
            this.currentOutfit.forEach((itemSet, category) => {
                if (itemSet && itemSet.size > 0) {
                    const categoryItems = Array.from(itemSet).map(item => ({
                        name: item.name,
                        file: item.file,
                        lowModel: item.lowModel,
                        highModel: item.highModel,
                        screenshot: item.screenshot,
                        diffuseMap: item.diffuseMap,
                        normalMap: item.normalMap,
                        specularMap: item.specularMap,
                        subcategory: item.subcategory,
                        hasLowQuality: item.hasLowQuality,
                        hasHighQuality: item.hasHighQuality,
                        hasDiffuseMap: item.hasDiffuseMap,
                        hasNormalMap: item.hasNormalMap,
                        hasSpecularMap: item.hasSpecularMap,
                        icon: item.icon
                    }));
                    items.push([category, categoryItems]);
                }
            });
            
            const outfitData = {
                items: items,
                timestamp: new Date().toISOString(),
                autoSave: true
            };
            
            // 同时保存到localStorage（用于恢复）和下载文件（用于备份）
            const dataStr = JSON.stringify(outfitData, null, 2);
            
            // 保存到localStorage用于恢复
            localStorage.setItem('autoSave_outfit', dataStr);
            
            // 保存到程序目录用于备份（限制文件数量）
            this.autoSaveWithLimit(dataStr);
            
            this.lastSaveTime = new Date();
            
            console.log('💾 自动保存完成:', new Date().toLocaleTimeString());
            
        } catch (error) {
            console.error('❌ 自动保存失败:', error);
        }
    }

    /**
     * 带数量限制的自动保存
     */
    autoSaveWithLimit(dataStr) {
        try {
            // 清理旧的自动保存文件（保持最多10个）
            this.cleanupOldAutoSaveFiles();
            
            // 创建新的自动保存文件
            const dataBlob = new Blob([dataStr], { type: 'application/json' });
            const fileName = `autosave_${Date.now()}.json`;
            
            // 将文件名存储到localStorage中用于管理
            const autoSaveFiles = JSON.parse(localStorage.getItem('autoSave_files') || '[]');
            autoSaveFiles.push(fileName);
            localStorage.setItem('autoSave_files', JSON.stringify(autoSaveFiles));
            
            this.downloadFile(dataBlob, fileName);
            
            console.log('📁 自动保存文件已创建:', fileName);
            
        } catch (error) {
            console.error('❌ 自动保存文件创建失败:', error);
        }
    }

    /**
     * 清理旧的自动保存文件
     */
    cleanupOldAutoSaveFiles() {
        try {
            const autoSaveFiles = JSON.parse(localStorage.getItem('autoSave_files') || '[]');
            const maxFiles = 10; // 最多保留10个自动保存文件
            
            if (autoSaveFiles.length >= maxFiles) {
                // 删除最旧的文件
                const filesToRemove = autoSaveFiles.slice(0, autoSaveFiles.length - maxFiles + 1);
                
                console.log(`🧹 清理 ${filesToRemove.length} 个旧的自动保存文件:`, filesToRemove);
                
                // 更新文件列表（保留最新的文件）
                const remainingFiles = autoSaveFiles.slice(filesToRemove.length);
                localStorage.setItem('autoSave_files', JSON.stringify(remainingFiles));
                
                // 注意：由于浏览器安全限制，无法直接删除已下载的文件
                // 这里只是从管理列表中移除，实际文件仍会保留在用户的下载目录中
                console.log('⚠️ 注意：由于浏览器安全限制，已下载的文件无法自动删除');
                console.log('💡 建议：请定期手动清理下载目录中的旧自动保存文件');
            }
            
        } catch (error) {
            console.error('❌ 清理自动保存文件失败:', error);
        }
    }

    /**
     * 从自动保存恢复
     */
    restoreFromAutoSave() {
        try {
            // 由于浏览器安全限制，无法直接读取程序目录文件
            // 改为从localStorage恢复（作为备用方案）
            const savedData = localStorage.getItem('autoSave_outfit');
            if (!savedData) return false;
            
            const outfitData = JSON.parse(savedData);
            
            // 检查是否是自动保存的数据
            if (!outfitData.autoSave) return false;
            
            // 检查时间戳（只恢复最近1小时内的自动保存）
            const saveTime = new Date(outfitData.timestamp);
            const now = new Date();
            const timeDiff = now - saveTime;
            
            if (timeDiff > 3600000) { // 1小时
                console.log('⏰ 自动保存数据过期，跳过恢复');
                return false;
            }
            
            this.loadOutfitFromData(outfitData);
            console.log('🔄 从自动保存恢复组合');
            return true;
            
        } catch (error) {
            console.error('❌ 恢复自动保存失败:', error);
            return false;
        }
    }

    /**
     * 重置搭配
     */
    resetOutfit() {
        console.log('🧹 开始重置搭配...');
        
        // 清空搭配数据
        this.currentOutfit.clear();
        console.log('✅ 搭配数据已清空');
        
        // 移除所有已加载的3D模型
        this.loadedModels.forEach(model => this.scene.remove(model));
        this.loadedModels.clear();
        console.log('✅ 3D模型已清除');
        
        // 重置当前搭配UI
        document.querySelectorAll('.outfit-item').forEach(item => {
            item.classList.remove('has-item');
            item.querySelector('.item-name').textContent = '无';
        });
        console.log('✅ 当前搭配UI已重置');
        
        // 清除所有物品卡片的选中状态
        document.querySelectorAll('.item-card').forEach(card => card.classList.remove('selected'));
        console.log('✅ 物品卡片选中状态已清除');
        
        // 更新所有物品卡片的状态（重要：修复"已添加"按钮不更新的问题）
        this.updateAllItemCardStatus();
        console.log('✅ 所有物品卡片状态已更新');
        
        console.log('🎉 搭配重置完成');
    }

    /**
     * 更新所有物品卡片的状态
     */
    updateAllItemCardStatus() {
        console.log('🔄 开始更新所有物品卡片状态...');
        
        // 获取所有类别
        const categories = ['head', 'neck', 'upper', 'gloves', 'waist', 'lower', 'feet', 'accessories'];
        
        categories.forEach(category => {
            // 获取当前类别的所有物品卡片
            const itemCards = document.querySelectorAll(`[data-category="${category}"]`);
            
            itemCards.forEach(card => {
                const itemName = card.dataset.itemName;
                const actionBtn = card.querySelector('.item-action');
                const statusDiv = card.querySelector('.item-status');
                
                // 检查物品是否在当前搭配中
                const isInOutfit = this.currentOutfit.has(category) && 
                                  Array.from(this.currentOutfit.get(category)).some(item => item.name === itemName);
                
                // 更新操作按钮
                if (actionBtn) {
                    if (isInOutfit) {
                        actionBtn.className = 'item-action remove';
                        actionBtn.dataset.action = 'remove';
                        actionBtn.title = '移除';
                        actionBtn.textContent = '✕';
                    } else {
                        actionBtn.className = 'item-action add';
                        actionBtn.dataset.action = 'add';
                        actionBtn.title = '添加';
                        actionBtn.textContent = '+';
                    }
                }
                
                // 更新状态指示器
                if (statusDiv) {
                    if (isInOutfit) {
                        statusDiv.className = 'item-status in-outfit';
                        statusDiv.textContent = '已添加';
                    } else {
                        statusDiv.className = 'item-status not-in-outfit';
                        statusDiv.textContent = '未添加';
                    }
                }
                
                console.log(`物品 ${itemName} (${category}) 状态已更新: ${isInOutfit ? '已添加' : '未添加'}`);
            });
        });
        
        console.log('✅ 所有物品卡片状态更新完成');
    }

    /**
     * 导出当前搭配
     */
    async exportCurrentOutfit() {
        const outfitList = [];
        this.currentOutfit.forEach((items, category) => {
            Array.from(items).forEach(item => {
                outfitList.push({...item, category});
            });
        });
        
        // 检查是否有手动加载的基础模型
        const hasManualBaseModel = this.baseModel && this.userSelectedModelFiles && this.userSelectedModelFiles.length > 0;
        
        if (outfitList.length === 0 && !hasManualBaseModel) {
            alert('请先选择一些时装物品或加载人体模型！');
            return;
        }
        
        console.log('=== 导出当前搭配 ===');
        console.log('搭配物品数量:', outfitList.length);
        if (hasManualBaseModel) {
            console.log('检测到手动加载的基础模型，将一并导出');
        }
        
        // 创建导出数据
        const exportData = {
            outfit: [],
            baseModel: null, // 手动加载的基础模型
            timestamp: new Date().toISOString(),
            gender: this.currentGender
        };
        
        // 处理手动加载的基础模型
        if (hasManualBaseModel) {
            console.log('处理手动加载的基础模型...');
            const baseModelData = {
                modelFiles: [],
                textureFiles: [],
                isManual: true
            };
            
            // 保存模型文件信息
            this.userSelectedModelFiles.forEach(file => {
                baseModelData.modelFiles.push({
                    name: file.name,
                    file: file // 保存File对象引用
                });
            });
            
            // 保存贴图文件信息
            if (this.userSelectedTextureFiles && this.userSelectedTextureFiles.length > 0) {
                this.userSelectedTextureFiles.forEach(file => {
                    baseModelData.textureFiles.push({
                        name: file.name,
                        file: file // 保存File对象引用
                    });
                });
            }
            
            exportData.baseModel = baseModelData;
            console.log(`基础模型: ${baseModelData.modelFiles.length} 个模型文件, ${baseModelData.textureFiles.length} 个贴图文件`);
        }
        
        // 处理每个搭配物品
        outfitList.forEach(item => {
            console.log(`处理物品: ${item.name} (类别: ${item.category})`);
            
            // 获取文件路径
            const lowQualityFile = item.lowModel || item.file;
            const highQualityFile = item.highModel;
            
            // 构建完整的文件路径
            const basePath = `assets/${this.currentGender}/${item.category}`;
            const fullLowQualityFile = lowQualityFile ? `${basePath}/${lowQualityFile}` : null;
            const fullHighQualityFile = highQualityFile ? `${basePath}/${highQualityFile}` : null;
            const fullScreenshot = item.screenshot ? `${basePath}/${item.screenshot}` : null;
            
            // 获取贴图文件路径（如果存在）
            const fullDiffuseMap = item.diffuseMap ? `${basePath}/${item.diffuseMap}` : null;
            const fullNormalMap = item.normalMap ? `${basePath}/${item.normalMap}` : null;
            const fullSpecularMap = item.specularMap ? `${basePath}/${item.specularMap}` : null;
            
            // 查找ZTL文件（如果存在）
            const ztlFileName = `${item.name}.ztl`;
            const fullZtlFile = `${basePath}/${ztlFileName}`;
            
            console.log(`低质量文件: ${lowQualityFile} -> ${fullLowQualityFile}`);
            console.log(`高质量文件: ${highQualityFile} -> ${fullHighQualityFile}`);
            console.log(`截图文件: ${item.screenshot} -> ${fullScreenshot}`);
            console.log(`颜色贴图: ${item.diffuseMap} -> ${fullDiffuseMap}`);
            console.log(`法线贴图: ${item.normalMap} -> ${fullNormalMap}`);
            console.log(`高光贴图: ${item.specularMap} -> ${fullSpecularMap}`);
            console.log(`ZTL文件: ${ztlFileName} -> ${fullZtlFile}`);
            
            exportData.outfit.push({
                name: item.name,
                category: item.category,
                subcategory: item.subcategory,
                lowQualityFile: fullLowQualityFile,
                highQualityFile: fullHighQualityFile,
                screenshot: fullScreenshot,
                diffuseMap: fullDiffuseMap,
                normalMap: fullNormalMap,
                specularMap: fullSpecularMap,
                ztlFile: fullZtlFile,
                // 添加调试信息
                debug: {
                    originalLowModel: item.lowModel,
                    originalFile: item.file,
                    originalHighModel: item.highModel,
                    originalScreenshot: item.screenshot,
                    originalDiffuseMap: item.diffuseMap,
                    originalNormalMap: item.normalMap,
                    originalSpecularMap: item.specularMap,
                    hasDiffuseMap: item.hasDiffuseMap,
                    hasNormalMap: item.hasNormalMap,
                    hasSpecularMap: item.hasSpecularMap,
                    basePath: basePath
                }
            });
        });
        
        console.log('导出数据:', exportData);
        
        // 直接复制文件到选择的目录
        await this.copyFilesDirectly(exportData);
    }
    
    /**
     * 直接复制文件到选择的目录
     */
    async copyFilesDirectly(exportData) {
        try {
            // 检查浏览器是否支持 File System Access API
            if (!('showDirectoryPicker' in window)) {
                alert('您的浏览器不支持直接文件复制功能。\n\n请使用 Chrome 86+ 或 Edge 86+ 浏览器。');
                return;
            }
            
            console.log('开始选择导出目录...');
            this.showNotification('请选择导出目录...', 'info');
            
            // 获取上次的导出路径
            const lastExportPath = this.getLastExportPath();
            console.log('上次导出路径:', lastExportPath);
            
            // 让用户选择导出目录
            // startIn 只接受特定的枚举值，不能使用自定义路径
            const directoryHandle = await window.showDirectoryPicker({
                mode: 'readwrite'
                // 移除 startIn 参数，因为它只接受特定的枚举值
            });
            
            console.log('选择的目录:', directoryHandle.name);
            
            // 保存当前选择的路径
            this.saveLastExportPath(directoryHandle.name);
            
            // 创建子目录
            const timestampDir = new Date().toISOString().split('T')[0];
            const baseDirName = `${this.currentGender}_${timestampDir}`;
            
            // 查找可用的目录名称（递增编号）
            const subDirName = await this.findAvailableDirectoryName(directoryHandle, baseDirName);
            console.log('使用目录名称:', subDirName);
            
            let exportDirHandle;
            try {
                exportDirHandle = await directoryHandle.getDirectoryHandle(subDirName, { create: true });
                console.log('创建子目录:', subDirName);
            } catch (error) {
                console.error('创建子目录失败:', error);
                this.showNotification('创建导出目录失败', 'error');
                return;
            }
            
            // 显示复制进度
            this.showNotification('正在复制文件...', 'info');
            
            const copiedFiles = [];
            const errors = [];
            
            // 复制每个物品的文件
            for (const item of exportData.outfit) {
                console.log(`处理物品: ${item.name}`);
                console.log(`调试信息:`, item.debug);
                console.log(`低质量文件路径: ${item.lowQualityFile}`);
                console.log(`高质量文件路径: ${item.highQualityFile}`);
                console.log(`截图文件路径: ${item.screenshot}`);
                
                // 复制低质量模型
                if (item.lowQualityFile) {
                    try {
                        console.log(`尝试复制低质量模型: ${item.lowQualityFile}`);
                        
                        // 确定正确的导出文件名
                        let exportFileName;
                        const originalLowModel = item.debug.originalLowModel;
                        if (originalLowModel && originalLowModel.includes('_game.obj')) {
                            // 如果是游戏模型，保持游戏模型命名
                            exportFileName = `${item.name}_game.obj`;
                        } else {
                            // 标准低质量模型
                            exportFileName = `${item.name}_low.obj`;
                        }
                        
                        const success = await this.copyFile(item.lowQualityFile, exportDirHandle, exportFileName);
                        if (success) {
                            copiedFiles.push(exportFileName);
                            console.log(`低质量模型复制成功: ${exportFileName}`);
                        } else {
                            errors.push(`复制失败: ${exportFileName}`);
                            console.log(`低质量模型复制失败: ${exportFileName}`);
                        }
                    } catch (error) {
                        console.error(`复制低质量模型失败: ${item.name}`, error);
                        errors.push(`复制失败: ${item.name}_low.obj - ${error.message}`);
                    }
                } else {
                    console.log(`物品 ${item.name} 没有低质量模型文件`);
                }
                
                // 复制高质量模型
                if (item.highQualityFile) {
                    try {
                        console.log(`尝试复制高质量模型: ${item.highQualityFile}`);
                        const success = await this.copyFile(item.highQualityFile, exportDirHandle, `${item.name}_hi.obj`);
                        if (success) {
                            copiedFiles.push(`${item.name}_hi.obj`);
                            console.log(`高质量模型复制成功: ${item.name}_hi.obj`);
                        } else {
                            errors.push(`复制失败: ${item.name}_hi.obj`);
                            console.log(`高质量模型复制失败: ${item.name}_hi.obj`);
                        }
                    } catch (error) {
                        console.error(`复制高质量模型失败: ${item.name}`, error);
                        errors.push(`复制失败: ${item.name}_hi.obj - ${error.message}`);
                    }
                } else {
                    console.log(`物品 ${item.name} 没有高质量模型文件`);
                }
                
                // 复制截图
                if (item.screenshot) {
                    try {
                        console.log(`尝试复制截图: ${item.screenshot}`);
                        const success = await this.copyFile(item.screenshot, exportDirHandle, `${item.name}_scr.jpg`);
                        if (success) {
                            copiedFiles.push(`${item.name}_scr.jpg`);
                            console.log(`截图复制成功: ${item.name}_scr.jpg`);
                        } else {
                            errors.push(`复制失败: ${item.name}_scr.jpg`);
                            console.log(`截图复制失败: ${item.name}_scr.jpg`);
                        }
                    } catch (error) {
                        console.error(`复制截图失败: ${item.name}`, error);
                        errors.push(`复制失败: ${item.name}_scr.jpg - ${error.message}`);
                    }
                } else {
                    console.log(`物品 ${item.name} 没有截图文件`);
                }
                
                // 复制颜色贴图（diffuse map）
                if (item.diffuseMap) {
                    try {
                        console.log(`尝试复制颜色贴图: ${item.diffuseMap}`);
                        const diffuseFileName = item.diffuseMap.split('/').pop();
                        const success = await this.copyFile(item.diffuseMap, exportDirHandle, diffuseFileName);
                        if (success) {
                            copiedFiles.push(diffuseFileName);
                            console.log(`颜色贴图复制成功: ${diffuseFileName}`);
                        } else {
                            errors.push(`复制失败: ${diffuseFileName}`);
                            console.log(`颜色贴图复制失败: ${diffuseFileName}`);
                        }
                    } catch (error) {
                        console.error(`复制颜色贴图失败: ${item.name}`, error);
                        errors.push(`复制失败: 颜色贴图 - ${error.message}`);
                    }
                } else {
                    console.log(`物品 ${item.name} 没有颜色贴图文件`);
                }
                
                // 复制法线贴图（normal map）
                if (item.normalMap) {
                    try {
                        console.log(`尝试复制法线贴图: ${item.normalMap}`);
                        const normalFileName = item.normalMap.split('/').pop();
                        const success = await this.copyFile(item.normalMap, exportDirHandle, normalFileName);
                        if (success) {
                            copiedFiles.push(normalFileName);
                            console.log(`法线贴图复制成功: ${normalFileName}`);
                        } else {
                            errors.push(`复制失败: ${normalFileName}`);
                            console.log(`法线贴图复制失败: ${normalFileName}`);
                        }
                    } catch (error) {
                        console.error(`复制法线贴图失败: ${item.name}`, error);
                        errors.push(`复制失败: 法线贴图 - ${error.message}`);
                    }
                } else {
                    console.log(`物品 ${item.name} 没有法线贴图文件`);
                }
                
                // 复制高光贴图（specular map）
                if (item.specularMap) {
                    try {
                        console.log(`尝试复制高光贴图: ${item.specularMap}`);
                        const specularFileName = item.specularMap.split('/').pop();
                        const success = await this.copyFile(item.specularMap, exportDirHandle, specularFileName);
                        if (success) {
                            copiedFiles.push(specularFileName);
                            console.log(`高光贴图复制成功: ${specularFileName}`);
                        } else {
                            errors.push(`复制失败: ${specularFileName}`);
                            console.log(`高光贴图复制失败: ${specularFileName}`);
                        }
                    } catch (error) {
                        console.error(`复制高光贴图失败: ${item.name}`, error);
                        errors.push(`复制失败: 高光贴图 - ${error.message}`);
                    }
                } else {
                    console.log(`物品 ${item.name} 没有高光贴图文件`);
                }
                
                // 复制ZTL文件（如果存在）
                if (item.ztlFile) {
                    try {
                        console.log(`尝试复制ZTL文件: ${item.ztlFile}`);
                        const ztlFileName = `${item.name}.ztl`;
                        // 尝试复制，如果文件不存在也不报错（因为ZTL是可选的）
                        const success = await this.copyFile(item.ztlFile, exportDirHandle, ztlFileName, true);
                        if (success) {
                            copiedFiles.push(ztlFileName);
                            console.log(`ZTL文件复制成功: ${ztlFileName}`);
                        } else {
                            console.log(`ZTL文件不存在或复制失败: ${ztlFileName} (这是正常的，ZTL文件是可选的)`);
                        }
                    } catch (error) {
                        // ZTL文件是可选的，失败不记录为错误
                        console.log(`ZTL文件不存在: ${item.name}.ztl (这是正常的，ZTL文件是可选的)`);
                    }
                }
            }
            
            // 处理手动加载的基础模型
            if (exportData.baseModel && exportData.baseModel.isManual) {
                console.log('处理手动加载的基础模型文件...');
                
                // 复制模型文件
                for (const modelFileInfo of exportData.baseModel.modelFiles) {
                    try {
                        const file = modelFileInfo.file; // File对象
                        const fileName = file.name;
                        console.log(`尝试复制基础模型文件: ${fileName}`);
                        
                        // 从File对象读取并写入
                        const fileHandle = await exportDirHandle.getFileHandle(fileName, { create: true });
                        const writable = await fileHandle.createWritable();
                        const buffer = await file.arrayBuffer();
                        await writable.write(buffer);
                        await writable.close();
                        
                        copiedFiles.push(fileName);
                        console.log(`基础模型文件复制成功: ${fileName}`);
                    } catch (error) {
                        console.error(`复制基础模型文件失败: ${modelFileInfo.name}`, error);
                        errors.push(`复制失败: ${modelFileInfo.name} - ${error.message}`);
                    }
                }
                
                // 复制贴图文件
                for (const textureFileInfo of exportData.baseModel.textureFiles) {
                    try {
                        const file = textureFileInfo.file; // File对象
                        const fileName = file.name;
                        console.log(`尝试复制基础模型贴图文件: ${fileName}`);
                        
                        // 从File对象读取并写入
                        const fileHandle = await exportDirHandle.getFileHandle(fileName, { create: true });
                        const writable = await fileHandle.createWritable();
                        const buffer = await file.arrayBuffer();
                        await writable.write(buffer);
                        await writable.close();
                        
                        copiedFiles.push(fileName);
                        console.log(`基础模型贴图文件复制成功: ${fileName}`);
                    } catch (error) {
                        console.error(`复制基础模型贴图文件失败: ${textureFileInfo.name}`, error);
                        errors.push(`复制失败: ${textureFileInfo.name} - ${error.message}`);
                    }
                }
            }
            
            // 处理手动加载的基础模型
            if (exportData.baseModel && exportData.baseModel.isManual) {
                console.log('处理手动加载的基础模型文件...');
                
                // 复制模型文件
                for (const modelFileInfo of exportData.baseModel.modelFiles) {
                    try {
                        const file = modelFileInfo.file; // File对象
                        const fileName = file.name;
                        console.log(`尝试复制基础模型文件: ${fileName}`);
                        
                        // 从File对象读取并写入
                        const fileHandle = await exportDirHandle.getFileHandle(fileName, { create: true });
                        const writable = await fileHandle.createWritable();
                        const buffer = await file.arrayBuffer();
                        await writable.write(buffer);
                        await writable.close();
                        
                        copiedFiles.push(fileName);
                        console.log(`✅ 基础模型文件复制成功: ${fileName}`);
                    } catch (error) {
                        console.error(`❌ 复制基础模型文件失败: ${modelFileInfo.name}`, error);
                        errors.push(`复制失败: ${modelFileInfo.name} - ${error.message}`);
                    }
                }
                
                // 复制贴图文件
                for (const textureFileInfo of exportData.baseModel.textureFiles) {
                    try {
                        const file = textureFileInfo.file; // File对象
                        const fileName = file.name;
                        console.log(`尝试复制基础模型贴图文件: ${fileName}`);
                        
                        // 从File对象读取并写入
                        const fileHandle = await exportDirHandle.getFileHandle(fileName, { create: true });
                        const writable = await fileHandle.createWritable();
                        const buffer = await file.arrayBuffer();
                        await writable.write(buffer);
                        await writable.close();
                        
                        copiedFiles.push(fileName);
                        console.log(`✅ 基础模型贴图文件复制成功: ${fileName}`);
                    } catch (error) {
                        console.error(`❌ 复制基础模型贴图文件失败: ${textureFileInfo.name}`, error);
                        errors.push(`复制失败: ${textureFileInfo.name} - ${error.message}`);
                    }
                }
            }
            
            // 创建搭配信息文件
            const outfitInfo = {
                gender: exportData.gender,
                timestamp: exportData.timestamp,
                exportTime: new Date().toISOString(),
                items: exportData.outfit.map(item => ({
                    name: item.name,
                    category: item.category,
                    subcategory: item.subcategory
                })),
                hasBaseModel: exportData.baseModel !== null,
                copiedFiles: copiedFiles,
                errors: errors
            };
            
            try {
                const infoFileHandle = await exportDirHandle.getFileHandle('outfit_info.json', { create: true });
                const writable = await infoFileHandle.createWritable();
                await writable.write(JSON.stringify(outfitInfo, null, 2));
                await writable.close();
                copiedFiles.push('outfit_info.json');
                console.log('搭配信息文件已创建');
            } catch (error) {
                console.error('创建搭配信息文件失败:', error);
                errors.push('创建搭配信息文件失败');
            }
            
            // 显示结果
            console.log('=== 导出完成 ===');
            console.log('复制文件数量:', copiedFiles.length);
            console.log('错误数量:', errors.length);
            
            this.showNotification(`导出完成！复制了 ${copiedFiles.length} 个文件`, 'success');
            
            let message = `导出完成！\n\n`;
            message += `成功复制 ${copiedFiles.length} 个文件\n`;
            message += `导出目录: ${subDirName}\n\n`;
            
            if (copiedFiles.length > 0) {
                message += `复制的文件:\n${copiedFiles.map(file => `• ${file}`).join('\n')}\n\n`;
            }
            
            if (errors.length > 0) {
                message += `错误:\n${errors.map(error => `• ${error}`).join('\n')}\n\n`;
            }
            
            alert(message);
            
        } catch (error) {
            if (error.name === 'AbortError') {
                console.log('用户取消了目录选择');
                this.showNotification('导出已取消', 'info');
            } else {
                console.error('导出过程中发生错误:', error);
                this.showNotification(`导出失败: ${error.message}`, 'error');
            }
        }
    }
    
    /**
     * 查找可用的目录名称（递增编号）
     */
    async findAvailableDirectoryName(parentDirHandle, baseName) {
        try {
            // 首先尝试基础名称
            let dirName = baseName;
            let counter = 1;
            
            // 检查目录是否已存在
            while (true) {
                try {
                    // 尝试获取目录句柄，如果不存在会抛出异常
                    await parentDirHandle.getDirectoryHandle(dirName);
                    // 如果目录存在，尝试下一个编号
                    counter++;
                    dirName = `${baseName}_${counter}`;
                    console.log(`目录 ${dirName} 已存在，尝试下一个: ${baseName}_${counter}`);
                } catch (error) {
                    // 目录不存在，可以使用这个名称
                    console.log(`找到可用目录名称: ${dirName}`);
                    break;
                }
            }
            
            return dirName;
            
        } catch (error) {
            console.error('查找可用目录名称失败:', error);
            // 如果出错，返回带时间戳的名称作为备用
            const timestamp = new Date().getTime();
            return `${baseName}_${timestamp}`;
        }
    }
    
    /**
     * 获取上次的导出路径
     */
    getLastExportPath() {
        try {
            const lastPath = localStorage.getItem('lastExportPath');
            console.log('从localStorage获取上次导出路径:', lastPath);
            return lastPath;
        } catch (error) {
            console.error('获取上次导出路径失败:', error);
            return null;
        }
    }
    
    /**
     * 保存上次的导出路径
     */
    saveLastExportPath(path) {
        try {
            localStorage.setItem('lastExportPath', path);
            console.log('保存导出路径到localStorage:', path);
            
            // 显示提示信息，告知用户下次会记住这个路径
            this.showNotification(`已记住导出路径: ${path}`, 'success');
        } catch (error) {
            console.error('保存导出路径失败:', error);
        }
    }
    
    /**
     * 复制单个文件
     */
    async copyFile(sourcePath, targetDirHandle, targetFileName, silentFail = false) {
        try {
            console.log(`开始复制文件: ${sourcePath} -> ${targetFileName}`);
            
            // 检查源文件路径
            if (!sourcePath) {
                if (silentFail) {
                    console.log(`源文件路径为空，跳过: ${targetFileName}`);
                    return false;
                }
                throw new Error(`源文件路径为空`);
            }
            
            // 获取源文件
            const response = await fetch(sourcePath);
            if (!response.ok) {
                if (silentFail) {
                    console.log(`文件不存在或无法获取: ${sourcePath} (状态码: ${response.status})，跳过`);
                    return false;
                }
                throw new Error(`无法获取源文件: ${sourcePath} (状态码: ${response.status})`);
            }
            
            const fileData = await response.arrayBuffer();
            console.log(`文件数据大小: ${fileData.byteLength} 字节`);
            
            if (fileData.byteLength === 0) {
                if (silentFail) {
                    console.log(`文件数据为空，跳过: ${sourcePath}`);
                    return false;
                }
                throw new Error(`文件数据为空: ${sourcePath}`);
            }
            
            // 创建目标文件
            const fileHandle = await targetDirHandle.getFileHandle(targetFileName, { create: true });
            const writable = await fileHandle.createWritable();
            
            // 写入文件数据
            await writable.write(fileData);
            await writable.close();
            
            console.log(`文件复制成功: ${sourcePath} -> ${targetFileName}`);
            return true;
            
        } catch (error) {
            if (silentFail) {
                console.log(`文件复制失败（静默）: ${sourcePath} -> ${targetFileName}`, error.message);
                return false;
            }
            console.error(`文件复制失败: ${sourcePath} -> ${targetFileName}`, error);
            return false;
        }
    }
    
    /**
     * 获取物品所属的类别
     */
    getCategoryForItem(item) {
        const genderData = this.outfitItems[this.currentGender];
        if (!genderData) return null;
        
        for (const [category, categoryData] of Object.entries(genderData)) {
            if (categoryData.items.some(categoryItem => categoryItem.name === item.name)) {
                return category;
            }
        }
        return null;
    }
    
    /**
     * 下载导出数据
     */
    downloadExportData(data) {
        const dataStr = JSON.stringify(data, null, 2);
        const dataBlob = new Blob([dataStr], {type: 'application/json'});
        const url = URL.createObjectURL(dataBlob);
        
        const link = document.createElement('a');
        link.href = url;
        link.download = `outfit_${this.currentGender}_${new Date().getTime()}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        
        console.log('导出文件已下载');
    }

    /**
     * 处理窗口大小变化
     */
    onWindowResize() {
        const width = this.viewer.clientWidth;
        const height = this.viewer.clientHeight;
        
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height);
    }

    /**
     * 渲染循环
     */
    render() {
        requestAnimationFrame(() => this.render());
        
        this.controls.update();
        
        // 更新灯光位置，使其跟随相机
        this.updateLightsPosition();
        
        this.renderer.render(this.scene, this.camera);
    }

    /**
     * 更新灯光位置，使其跟随相机移动
     */
    updateLightsPosition() {
        if (!this.camera || !this.lightOffsets) return;
        
        // 获取相机位置
        const cameraPos = this.camera.position;
        
        // 获取相机的方向向量和右向量、上向量
        const cameraDirection = new THREE.Vector3();
        this.camera.getWorldDirection(cameraDirection);
        
        const cameraRight = new THREE.Vector3();
        cameraRight.crossVectors(this.camera.up, cameraDirection).normalize();
        
        const cameraUp = new THREE.Vector3();
        cameraUp.crossVectors(cameraDirection, cameraRight).normalize();
        
        // 主光源 - 相机前上方
        const keyOffset = this.lightOffsets.key;
        this.keyLight.position.copy(cameraPos)
            .add(cameraDirection.clone().multiplyScalar(keyOffset.z))
            .add(cameraUp.clone().multiplyScalar(keyOffset.y))
            .add(cameraRight.clone().multiplyScalar(keyOffset.x));
        
        // 左侧补光
        const fill1Offset = this.lightOffsets.fill1;
        this.fillLight1.position.copy(cameraPos)
            .add(cameraDirection.clone().multiplyScalar(fill1Offset.z))
            .add(cameraUp.clone().multiplyScalar(fill1Offset.y))
            .add(cameraRight.clone().multiplyScalar(fill1Offset.x));
        
        // 右侧补光
        const fill2Offset = this.lightOffsets.fill2;
        this.fillLight2.position.copy(cameraPos)
            .add(cameraDirection.clone().multiplyScalar(fill2Offset.z))
            .add(cameraUp.clone().multiplyScalar(fill2Offset.y))
            .add(cameraRight.clone().multiplyScalar(fill2Offset.x));
        
        // 背光
        const backOffset = this.lightOffsets.back;
        this.backLight.position.copy(cameraPos)
            .add(cameraDirection.clone().multiplyScalar(backOffset.z))
            .add(cameraUp.clone().multiplyScalar(backOffset.y))
            .add(cameraRight.clone().multiplyScalar(backOffset.x));
        
        // 顶部补光
        if (this.topLight && this.lightOffsets.top) {
            const topOffset = this.lightOffsets.top;
            this.topLight.position.copy(cameraPos)
                .add(cameraDirection.clone().multiplyScalar(topOffset.z))
                .add(cameraUp.clone().multiplyScalar(topOffset.y))
                .add(cameraRight.clone().multiplyScalar(topOffset.x));
        }
    }

    /**
     * 保存当前相机设置到localStorage
     */
    saveCameraSettings() {
        const cameraSettings = {
            position: {
                x: this.camera.position.x,
                y: this.camera.position.y,
                z: this.camera.position.z
            },
            target: {
                x: this.controls.target.x,
                y: this.controls.target.y,
                z: this.controls.target.z
            }
        };
        
        try {
            // 保存到localStorage
            localStorage.setItem('cameraSettings', JSON.stringify(cameraSettings));
            
            // 更新默认相机设置（这样下次初始化时会使用这个视角）
            this.defaultCameraSettings = cameraSettings;
            
            // 显示保存成功提示
            this.showNotification('视角已保存为默认值！刷新页面后将使用此视角', 'success');
            console.log('✅ 相机设置已保存为默认值:', cameraSettings);
            console.log('📌 下次启动应用时将自动使用此视角');
        } catch (error) {
            console.error('❌ 保存相机设置失败:', error);
            this.showNotification('保存视角失败！', 'error');
        }
    }

    /**
     * 从localStorage加载相机设置
     */
    loadCameraSettings() {
        try {
            const savedSettings = localStorage.getItem('cameraSettings');
            if (savedSettings) {
                const settings = JSON.parse(savedSettings);
                // 将保存的视角设置为默认视角
                this.defaultCameraSettings = settings;
                console.log('✅ 已加载保存的相机设置作为默认视角:', settings);
            } else {
                console.log('ℹ️ 未找到保存的相机设置，使用代码中的默认值:', this.defaultCameraSettings);
            }
        } catch (error) {
            console.error('❌ 加载相机设置失败:', error);
            console.log('使用代码中的默认值:', this.defaultCameraSettings);
        }
    }

    /**
     * 显示通知消息
     */
    showNotification(message, type = 'info') {
        // 创建通知元素
        const notification = document.createElement('div');
        notification.className = `notification notification-${type}`;
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed;
            top: 80px;
            right: 20px;
            padding: 15px 25px;
            background: ${type === 'success' ? '#28a745' : type === 'error' ? '#dc3545' : '#007bff'};
            color: white;
            border-radius: 5px;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
            z-index: 10000;
            font-size: 14px;
            animation: slideIn 0.3s ease-out;
        `;
        
        document.body.appendChild(notification);
        
        // 3秒后自动移除
        setTimeout(() => {
            notification.style.animation = 'slideOut 0.3s ease-out';
            setTimeout(() => {
                document.body.removeChild(notification);
            }, 300);
        }, 3000);
    }

    /**
     * 初始化自动刷新
     */
    initAutoRefresh() {
        // 加载自动刷新客户端脚本
        const script = document.createElement('script');
        script.src = 'auto_refresh_client.js';
        script.onload = () => {
            console.log('✅ 自动刷新客户端已加载');
            // 等待短暂时间确保window.outfitManager已完全初始化
            setTimeout(() => {
                console.log('🚀 启动时自动刷新资源...');
                this.refreshResources();
            }, 100);
        };
        script.onerror = () => {
            console.warn('⚠️ 自动刷新客户端加载失败');
        };
        document.head.appendChild(script);
    }
    
    /**
     * 刷新资源
     */
    refreshResources() {
        console.log('🔄 开始刷新资源...');
        console.log('当前类别:', this.currentCategory);
        console.log('当前性别:', this.currentGender);
        
        // 显示刷新提示
        this.showNotification('正在刷新资源...', 'info');
        
        // 调用服务器API触发资源扫描
        fetch('/api/refresh-resources')
            .then(response => response.json())
            .then(data => {
                if (data.success) {
                    console.log('✅ 服务器资源扫描完成');
                    
                    // 清理贴图缓存，确保新的UV设置生效
                    this.clearTextureCache();
                    
                    // 重新加载资源数据
                    return this.loadSampleData();
                } else {
                    throw new Error(data.message || '服务器扫描失败');
                }
            })
            .then(() => {
                console.log('✅ 资源数据刷新完成');
                console.log('资源数据已更新:', this.outfitItems);
                
                // 重新加载所有已加载模型的贴图
                console.log('🔄 重新加载贴图...');
                this.reloadAllTextures();
                
                // 显示成功通知
                this.showNotification('资源和贴图已刷新', 'success');
            })
            .catch(error => {
                console.error('❌ 资源刷新失败:', error);
                this.showNotification('资源刷新失败: ' + error.message, 'error');
                
                // 如果API调用失败，尝试本地刷新
                console.log('🔄 尝试本地刷新...');
                this.performLocalRefresh();
            });
    }

    /**
     * 执行本地刷新（备用方案）
     */
    performLocalRefresh() {
        try {
            // 清理贴图缓存
            this.clearTextureCache();
            
            // 重新加载资源数据
            this.loadSampleData().then(() => {
                console.log('✅ 本地资源数据刷新完成');
                
                // 重新加载贴图
                this.reloadAllTextures();
                
                // 显示成功通知
                this.showNotification('本地资源刷新完成', 'success');
            }).catch(error => {
                console.error('❌ 本地资源刷新失败:', error);
                this.showNotification('本地资源刷新失败', 'error');
            });
        } catch (error) {
            console.error('❌ 本地刷新执行失败:', error);
            this.showNotification('本地刷新失败', 'error');
        }
    }

    /**
     * 初始化灯光控制面板
     */
    initLightingPanel() {
        // 更新所有滑块的值显示
        const updateSliderValue = (sliderId, valueId) => {
            const slider = document.getElementById(sliderId);
            const valueSpan = document.getElementById(valueId);
            if (slider && valueSpan) {
                valueSpan.textContent = slider.value;
            }
        };
        
        // 环境光强度
        const ambientIntensity = document.getElementById('ambientIntensity');
        if (ambientIntensity) {
            ambientIntensity.addEventListener('input', (e) => {
                updateSliderValue('ambientIntensity', 'ambientIntensityValue');
                if (this.ambientLight) {
                    this.ambientLight.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 半球光强度
        const hemisphereIntensity = document.getElementById('hemisphereIntensity');
        if (hemisphereIntensity) {
            hemisphereIntensity.addEventListener('input', (e) => {
                updateSliderValue('hemisphereIntensity', 'hemisphereIntensityValue');
                if (this.hemisphereLight) {
                    this.hemisphereLight.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 半球光天空色
        const hemisphereSkyColor = document.getElementById('hemisphereSkyColor');
        if (hemisphereSkyColor) {
            hemisphereSkyColor.addEventListener('input', (e) => {
                if (this.hemisphereLight) {
                    this.hemisphereLight.color.setHex(parseInt(e.target.value.replace('#', ''), 16));
                }
            });
        }
        
        // 半球光地面色
        const hemisphereGroundColor = document.getElementById('hemisphereGroundColor');
        if (hemisphereGroundColor) {
            hemisphereGroundColor.addEventListener('input', (e) => {
                if (this.hemisphereLight) {
                    this.hemisphereLight.groundColor.setHex(parseInt(e.target.value.replace('#', ''), 16));
                }
            });
        }
        
        // 主光源强度
        const keyLightIntensity = document.getElementById('keyLightIntensity');
        if (keyLightIntensity) {
            keyLightIntensity.addEventListener('input', (e) => {
                updateSliderValue('keyLightIntensity', 'keyLightIntensityValue');
                if (this.keyLight) {
                    this.keyLight.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 主光源位置
        const keyLightX = document.getElementById('keyLightX');
        const keyLightY = document.getElementById('keyLightY');
        const keyLightZ = document.getElementById('keyLightZ');
        if (keyLightX && keyLightY && keyLightZ) {
            const updateKeyLightPosition = () => {
                if (this.keyLight && this.lightOffsets) {
                    this.lightOffsets.key.set(
                        parseFloat(keyLightX.value),
                        parseFloat(keyLightY.value),
                        parseFloat(keyLightZ.value)
                    );
                    this.updateLightsPosition();
                }
            };
            keyLightX.addEventListener('input', updateKeyLightPosition);
            keyLightY.addEventListener('input', updateKeyLightPosition);
            keyLightZ.addEventListener('input', updateKeyLightPosition);
        }
        
        // 左侧补光强度
        const fillLight1Intensity = document.getElementById('fillLight1Intensity');
        if (fillLight1Intensity) {
            fillLight1Intensity.addEventListener('input', (e) => {
                updateSliderValue('fillLight1Intensity', 'fillLight1IntensityValue');
                if (this.fillLight1) {
                    this.fillLight1.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 右侧补光强度
        const fillLight2Intensity = document.getElementById('fillLight2Intensity');
        if (fillLight2Intensity) {
            fillLight2Intensity.addEventListener('input', (e) => {
                updateSliderValue('fillLight2Intensity', 'fillLight2IntensityValue');
                if (this.fillLight2) {
                    this.fillLight2.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 背光强度
        const backLightIntensity = document.getElementById('backLightIntensity');
        if (backLightIntensity) {
            backLightIntensity.addEventListener('input', (e) => {
                updateSliderValue('backLightIntensity', 'backLightIntensityValue');
                if (this.backLight) {
                    this.backLight.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 顶部补光强度
        const topLightIntensity = document.getElementById('topLightIntensity');
        if (topLightIntensity) {
            topLightIntensity.addEventListener('input', (e) => {
                updateSliderValue('topLightIntensity', 'topLightIntensityValue');
                if (this.topLight) {
                    this.topLight.intensity = parseFloat(e.target.value);
                }
            });
        }
        
        // 渲染器曝光度
        const rendererExposure = document.getElementById('rendererExposure');
        if (rendererExposure) {
            rendererExposure.addEventListener('input', (e) => {
                updateSliderValue('rendererExposure', 'rendererExposureValue');
                if (this.renderer) {
                    this.renderer.toneMappingExposure = parseFloat(e.target.value);
                }
            });
        }
    }
    
    /**
     * 打开灯光控制面板
     */
    openLightingPanel() {
        const panel = document.getElementById('lightingPanel');
        if (panel) {
            // 更新面板中的当前值
            this.updateLightingPanelValues();
            panel.classList.remove('hidden');
            
            // 初始化拖拽功能
            this.initLightingPanelDrag();
        }
    }
    
    /**
     * 初始化灯光面板拖拽功能
     */
    initLightingPanelDrag() {
        const panel = document.getElementById('lightingPanel');
        const modalContent = panel?.querySelector('.modal-content');
        const modalHeader = panel?.querySelector('.modal-header');
        
        if (!panel || !modalContent || !modalHeader) return;
        
        let isDragging = false;
        let currentX = 0;
        let currentY = 0;
        let initialX = 0;
        let initialY = 0;
        
        // 从头部开始拖拽
        modalHeader.style.cursor = 'move';
        modalHeader.addEventListener('mousedown', (e) => {
            if (e.target.classList.contains('modal-close')) return; // 关闭按钮不触发拖拽
            
            isDragging = true;
            initialX = e.clientX - (panel.offsetLeft || 0);
            initialY = e.clientY - (panel.offsetTop || 0);
            
            // 移除居中定位，改为绝对定位
            modalContent.style.position = 'absolute';
            modalContent.style.margin = '0';
            
            document.addEventListener('mousemove', dragPanel);
            document.addEventListener('mouseup', stopDrag);
            
            e.preventDefault();
        });
        
        const dragPanel = (e) => {
            if (!isDragging) return;
            
            currentX = e.clientX - initialX;
            currentY = e.clientY - initialY;
            
            // 限制在视口内
            const maxX = window.innerWidth - modalContent.offsetWidth;
            const maxY = window.innerHeight - modalContent.offsetHeight;
            
            currentX = Math.max(0, Math.min(currentX, maxX));
            currentY = Math.max(0, Math.min(currentY, maxY));
            
            modalContent.style.left = currentX + 'px';
            modalContent.style.top = currentY + 'px';
        };
        
        const stopDrag = () => {
            isDragging = false;
            document.removeEventListener('mousemove', dragPanel);
            document.removeEventListener('mouseup', stopDrag);
        };
    }
    
    /**
     * 关闭灯光控制面板
     */
    closeLightingPanel() {
        const panel = document.getElementById('lightingPanel');
        if (panel) {
            panel.classList.add('hidden');
        }
    }
    
    /**
     * 更新灯光控制面板中的值
     */
    updateLightingPanelValues() {
        if (this.ambientLight) {
            const slider = document.getElementById('ambientIntensity');
            const valueSpan = document.getElementById('ambientIntensityValue');
            if (slider) slider.value = this.ambientLight.intensity;
            if (valueSpan) valueSpan.textContent = this.ambientLight.intensity.toFixed(1);
        }
        
        if (this.hemisphereLight) {
            const slider = document.getElementById('hemisphereIntensity');
            const valueSpan = document.getElementById('hemisphereIntensityValue');
            if (slider) slider.value = this.hemisphereLight.intensity;
            if (valueSpan) valueSpan.textContent = this.hemisphereLight.intensity.toFixed(1);
            
            const skyColor = document.getElementById('hemisphereSkyColor');
            const groundColor = document.getElementById('hemisphereGroundColor');
            if (skyColor) skyColor.value = '#' + this.hemisphereLight.color.getHexString();
            if (groundColor) groundColor.value = '#' + this.hemisphereLight.groundColor.getHexString();
        }
        
        if (this.keyLight) {
            const slider = document.getElementById('keyLightIntensity');
            const valueSpan = document.getElementById('keyLightIntensityValue');
            if (slider) slider.value = this.keyLight.intensity;
            if (valueSpan) valueSpan.textContent = this.keyLight.intensity.toFixed(1);
            
            if (this.lightOffsets && this.lightOffsets.key) {
                const xInput = document.getElementById('keyLightX');
                const yInput = document.getElementById('keyLightY');
                const zInput = document.getElementById('keyLightZ');
                if (xInput) xInput.value = this.lightOffsets.key.x;
                if (yInput) yInput.value = this.lightOffsets.key.y;
                if (zInput) zInput.value = this.lightOffsets.key.z;
            }
        }
        
        if (this.fillLight1) {
            const slider = document.getElementById('fillLight1Intensity');
            const valueSpan = document.getElementById('fillLight1IntensityValue');
            if (slider) slider.value = this.fillLight1.intensity;
            if (valueSpan) valueSpan.textContent = this.fillLight1.intensity.toFixed(1);
        }
        
        if (this.fillLight2) {
            const slider = document.getElementById('fillLight2Intensity');
            const valueSpan = document.getElementById('fillLight2IntensityValue');
            if (slider) slider.value = this.fillLight2.intensity;
            if (valueSpan) valueSpan.textContent = this.fillLight2.intensity.toFixed(1);
        }
        
        if (this.backLight) {
            const slider = document.getElementById('backLightIntensity');
            const valueSpan = document.getElementById('backLightIntensityValue');
            if (slider) slider.value = this.backLight.intensity;
            if (valueSpan) valueSpan.textContent = this.backLight.intensity.toFixed(1);
        }
        
        if (this.topLight) {
            const slider = document.getElementById('topLightIntensity');
            const valueSpan = document.getElementById('topLightIntensityValue');
            if (slider) slider.value = this.topLight.intensity;
            if (valueSpan) valueSpan.textContent = this.topLight.intensity.toFixed(1);
        }
        
        if (this.renderer) {
            const slider = document.getElementById('rendererExposure');
            const valueSpan = document.getElementById('rendererExposureValue');
            if (slider) slider.value = this.renderer.toneMappingExposure;
            if (valueSpan) valueSpan.textContent = this.renderer.toneMappingExposure.toFixed(1);
        }
    }
    
    /**
     * 重置灯光为默认值
     */
    resetLighting() {
        // 重新设置灯光
        this.setupLighting();
        
        // 更新面板值
        this.updateLightingPanelValues();
        
        this.showNotification('灯光已重置为默认值', 'success');
    }
    
    /**
     * 初始化材质控制面板
     */
    initMaterialPanel() {
        // 更新模型列表
        this.updateMaterialModelList();
        
        // 应用范围选择
        const materialTarget = document.getElementById('materialTarget');
        if (materialTarget) {
            materialTarget.addEventListener('change', () => {
                this.updateMaterialModelList();
            });
        }
        
        // 模型选择
        const materialModelSelect = document.getElementById('materialModelSelect');
        if (materialModelSelect) {
            materialModelSelect.addEventListener('change', () => {
                this.updateMaterialPanelValues();
            });
        }
        
        // PBR模式开关
        const pbrEnabled = document.getElementById('pbrEnabled');
        if (pbrEnabled) {
            pbrEnabled.addEventListener('change', (e) => {
                const enabled = e.target.checked;
                const valueSpan = document.getElementById('pbrEnabledValue');
                if (valueSpan) valueSpan.textContent = enabled ? '启用' : '禁用';
                
                // 切换PBR模式
                this.pbrEnabled = enabled;
                this.applyMaterialSettingsToTarget();
                
                // 显示/隐藏相关参数
                const pbrParams = document.getElementById('pbrParams');
                const phongParams = document.getElementById('phongParams');
                if (pbrParams) pbrParams.style.display = enabled ? 'block' : 'none';
                if (phongParams) phongParams.style.display = enabled ? 'none' : 'block';
            });
        }
        
        // 法线贴图开关
        const normalMapEnabled = document.getElementById('normalMapEnabled');
        if (normalMapEnabled) {
            normalMapEnabled.addEventListener('change', (e) => {
                this.normalMapEnabled = e.target.checked;
                const valueSpan = document.getElementById('normalMapEnabledValue');
                if (valueSpan) valueSpan.textContent = e.target.checked ? '启用' : '禁用';
                this.applyMaterialSettingsToTarget();
            });
        }
        
        // 基础颜色
        const materialColor = document.getElementById('materialColor');
        if (materialColor) {
            materialColor.addEventListener('input', (e) => {
                const color = parseInt(e.target.value.replace('#', ''), 16);
                this.applyMaterialColorToTarget(color);
            });
        }
        
        // 金属度
        const materialMetalness = document.getElementById('materialMetalness');
        if (materialMetalness) {
            materialMetalness.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('materialMetalnessValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(2);
                this.applyMaterialPropertyToTarget('metalness', value);
            });
        }
        
        // 粗糙度
        const materialRoughness = document.getElementById('materialRoughness');
        if (materialRoughness) {
            materialRoughness.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('materialRoughnessValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(2);
                this.applyMaterialPropertyToTarget('roughness', value);
            });
        }
        
        // 高光强度（传统材质）
        const materialShininess = document.getElementById('materialShininess');
        if (materialShininess) {
            materialShininess.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('materialShininessValue');
                if (valueSpan) valueSpan.textContent = value;
                this.applyMaterialPropertyToTarget('shininess', value);
            });
        }
        
        // 高光颜色（传统材质）
        const materialSpecular = document.getElementById('materialSpecular');
        if (materialSpecular) {
            materialSpecular.addEventListener('input', (e) => {
                const color = parseInt(e.target.value.replace('#', ''), 16);
                this.applyMaterialPropertyToTarget('specular', new THREE.Color(color));
            });
        }
        
        // 法线强度
        const normalScale = document.getElementById('normalScale');
        if (normalScale) {
            normalScale.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('normalScaleValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(1);
                this.applyNormalScaleToTarget(value);
            });
        }
        
        // AO强度
        const aoMapIntensity = document.getElementById('aoMapIntensity');
        if (aoMapIntensity) {
            aoMapIntensity.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('aoMapIntensityValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(1);
                this.applyMaterialPropertyToTarget('aoMapIntensity', value);
            });
        }
        
        // 透明度
        const materialOpacity = document.getElementById('materialOpacity');
        if (materialOpacity) {
            materialOpacity.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('materialOpacityValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(2);
                this.applyMaterialPropertyToTarget('opacity', value);
                this.applyMaterialPropertyToTarget('transparent', value < 1.0);
            });
        }
        
        // 自发光强度
        const materialEmissiveIntensity = document.getElementById('materialEmissiveIntensity');
        if (materialEmissiveIntensity) {
            materialEmissiveIntensity.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('materialEmissiveIntensityValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(2);
                this.applyEmissiveToTarget(value);
            });
        }
        
        // 自发光颜色
        const materialEmissiveColor = document.getElementById('materialEmissiveColor');
        if (materialEmissiveColor) {
            materialEmissiveColor.addEventListener('input', (e) => {
                const color = parseInt(e.target.value.replace('#', ''), 16);
                const intensity = materialEmissiveIntensity ? parseFloat(materialEmissiveIntensity.value) : 0;
                this.applyEmissiveToTarget(intensity, color);
            });
        }
        
        // 色彩空间设置
        const diffuseColorSpace = document.getElementById('diffuseColorSpace');
        if (diffuseColorSpace) {
            diffuseColorSpace.addEventListener('change', (e) => {
                this.updateTextureColorSpace('diffuse', THREE[e.target.value]);
            });
        }
        
        const nonColorColorSpace = document.getElementById('nonColorColorSpace');
        if (nonColorColorSpace) {
            nonColorColorSpace.addEventListener('change', (e) => {
                this.updateTextureColorSpace('nonColor', THREE[e.target.value]);
            });
        }
        
        const rendererColorSpace = document.getElementById('rendererColorSpace');
        if (rendererColorSpace) {
            rendererColorSpace.addEventListener('change', (e) => {
                if (this.renderer && this.renderer.outputColorSpace !== undefined) {
                    this.renderer.outputColorSpace = THREE[e.target.value];
                }
            });
        }
        
        // 伽马校正
        const gammaCorrection = document.getElementById('gammaCorrection');
        if (gammaCorrection) {
            gammaCorrection.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                const valueSpan = document.getElementById('gammaCorrectionValue');
                if (valueSpan) valueSpan.textContent = value.toFixed(1);
                
                // 应用伽马校正到颜色贴图
                // Three.js r152+ 使用 colorSpace，但我们可以通过调整贴图的处理方式来实现伽马校正
                this.applyGammaCorrection(value);
            });
        }
    }
    
    /**
     * 更新材质模型列表
     */
    updateMaterialModelList() {
        const materialModelSelect = document.getElementById('materialModelSelect');
        const materialTarget = document.getElementById('materialTarget');
        if (!materialModelSelect || !materialTarget) return;
        
        materialModelSelect.innerHTML = '<option value="">-- 选择模型 --</option>';
        
        if (materialTarget.value === 'all') {
            materialModelSelect.disabled = true;
            return;
        }
        
        materialModelSelect.disabled = false;
        
        // 收集所有模型（使用多种方式获取名称）
        const models = new Map();
        this.scene.traverse((obj) => {
            if (obj.isMesh && obj.material) {
                // 尝试多种方式获取模型名称
                let name = '未知模型';
                if (obj.userData.filename) {
                    name = obj.userData.filename.replace(/\.(obj|OBJ)$/, '');
                } else if (obj.userData.category) {
                    name = obj.userData.category;
                } else if (obj.userData.modelPart) {
                    name = obj.userData.modelPart;
                } else if (obj.name) {
                    name = obj.name;
                } else if (obj.parent && obj.parent.name) {
                    name = obj.parent.name;
                }
                
                // 使用类别+文件名作为唯一标识
                const category = obj.userData.category || 'BaseModel';
                const filename = obj.userData.filename || name;
                const key = `${category}_${filename}_${obj.uuid}`;
                
                if (!models.has(key)) {
                    models.set(key, {
                        key: key,
                        name: `${category === 'BaseModel' ? '人体模型' : category}: ${name}`,
                        mesh: obj
                    });
                }
            }
        });
        
        // 也检查loadedModels Map
        this.loadedModels.forEach((model, key) => {
            if (model) {
                model.traverse((obj) => {
                    if (obj.isMesh && obj.material) {
                        let name = key.split('_').pop() || '模型';
                        const category = obj.userData.category || key.split('_')[0] || 'BaseModel';
                        const filename = obj.userData.filename || name;
                        const uniqueKey = `${category}_${filename}_${obj.uuid}`;
                        
                        if (!models.has(uniqueKey)) {
                            models.set(uniqueKey, {
                                key: uniqueKey,
                                name: `${category === 'BaseModel' ? '人体模型' : category}: ${name}`,
                                mesh: obj
                            });
                        }
                    }
                });
            }
        });
        
        // 添加到下拉列表
        models.forEach(model => {
            const option = document.createElement('option');
            option.value = model.key;
            option.textContent = model.name;
            materialModelSelect.appendChild(option);
        });
        
        console.log(`📋 材质控制面板：找到 ${models.size} 个模型`);
    }
    
    /**
     * 获取目标模型列表
     */
    getTargetMeshes() {
        const materialTarget = document.getElementById('materialTarget');
        const materialModelSelect = document.getElementById('materialModelSelect');
        
        if (!materialTarget) return [];
        
        const meshes = [];
        
        if (materialTarget.value === 'all') {
            // 所有模型
            this.scene.traverse((obj) => {
                if (obj.isMesh && obj.material) {
                    meshes.push(obj);
                }
            });
        } else if (materialTarget.value === 'selected' && materialModelSelect) {
            const selectedKey = materialModelSelect.value;
            if (selectedKey) {
                this.scene.traverse((obj) => {
                    if (obj.isMesh && obj.material) {
                        const name = obj.userData.filename || obj.userData.category || '未知模型';
                        const key = `${name}_${obj.uuid}`;
                        if (key === selectedKey) {
                            meshes.push(obj);
                        }
                    }
                });
            } else {
                // 选中的模型（通过item-card.selected）
                const selectedCard = document.querySelector('.item-card.selected');
                if (selectedCard) {
                    const category = selectedCard.dataset.category;
                    const filename = selectedCard.dataset.itemFile;
                    if (category && filename) {
                        this.scene.traverse((obj) => {
                            if (obj.isMesh && obj.material && 
                                obj.userData.category === category && 
                                obj.userData.filename === filename) {
                                meshes.push(obj);
                            }
                        });
                    }
                }
            }
        }
        
        return meshes;
    }
    
    /**
     * 应用伽马校正
     */
    applyGammaCorrection(gamma) {
        const meshes = this.getTargetMeshes();
        meshes.forEach(mesh => {
            if (mesh.material) {
                // 对颜色贴图应用伽马校正
                if (mesh.material.map) {
                    // 通过调整贴图的处理方式来实现伽马校正
                    // 注意：Three.js r152+ 主要通过 colorSpace 控制，但我们可以通过调整颜色值
                    mesh.material.map.needsUpdate = true;
                }
                mesh.material.needsUpdate = true;
            }
        });
        
        // 更新渲染器的色调映射曝光（间接影响伽马）
        if (this.renderer) {
            // 伽马值越高，需要降低曝光来补偿
            const exposure = 1.0 / (gamma / 2.2);
            this.renderer.toneMappingExposure = Math.max(0.1, Math.min(2.0, exposure));
        }
    }
    
    /**
     * 更新贴图色彩空间
     */
    updateTextureColorSpace(type, colorSpace) {
        const meshes = this.getTargetMeshes();
        meshes.forEach(mesh => {
            if (mesh.material) {
                if (type === 'diffuse') {
                    // 更新颜色贴图
                    if (mesh.material.map && mesh.material.map.colorSpace !== undefined) {
                        mesh.material.map.colorSpace = colorSpace;
                        mesh.material.map.needsUpdate = true;
                    }
                    if (mesh.material.specularMap && mesh.material.specularMap.colorSpace !== undefined) {
                        mesh.material.specularMap.colorSpace = colorSpace;
                        mesh.material.specularMap.needsUpdate = true;
                    }
                } else if (type === 'nonColor') {
                    // 更新非颜色贴图
                    if (mesh.material.normalMap && mesh.material.normalMap.colorSpace !== undefined) {
                        mesh.material.normalMap.colorSpace = colorSpace;
                        mesh.material.normalMap.needsUpdate = true;
                    }
                    if (mesh.material.roughnessMap && mesh.material.roughnessMap.colorSpace !== undefined) {
                        mesh.material.roughnessMap.colorSpace = colorSpace;
                        mesh.material.roughnessMap.needsUpdate = true;
                    }
                    if (mesh.material.metalnessMap && mesh.material.metalnessMap.colorSpace !== undefined) {
                        mesh.material.metalnessMap.colorSpace = colorSpace;
                        mesh.material.metalnessMap.needsUpdate = true;
                    }
                    if (mesh.material.aoMap && mesh.material.aoMap.colorSpace !== undefined) {
                        mesh.material.aoMap.colorSpace = colorSpace;
                        mesh.material.aoMap.needsUpdate = true;
                    }
                }
                mesh.material.needsUpdate = true;
            }
        });
    }
    
    /**
     * 打开材质控制面板
     */
    openMaterialPanel() {
        const panel = document.getElementById('materialPanel');
        if (panel) {
            // 更新模型列表
            this.updateMaterialModelList();
            // 更新面板中的当前值
            this.updateMaterialPanelValues();
            panel.classList.remove('hidden');
            
            // 初始化拖拽功能
            this.initMaterialPanelDrag();
        }
    }
    
    /**
     * 关闭材质控制面板
     */
    closeMaterialPanel() {
        const panel = document.getElementById('materialPanel');
        if (panel) {
            panel.classList.add('hidden');
        }
    }
    
    /**
     * 初始化材质面板拖拽功能
     */
    initMaterialPanelDrag() {
        const panel = document.getElementById('materialPanel');
        const modalContent = panel?.querySelector('.modal-content');
        const modalHeader = panel?.querySelector('.modal-header');
        
        if (!panel || !modalContent || !modalHeader) return;
        
        let isDragging = false;
        let currentX = 0;
        let currentY = 0;
        let initialX = 0;
        let initialY = 0;
        
        // 从头部开始拖拽
        modalHeader.style.cursor = 'move';
        modalHeader.addEventListener('mousedown', (e) => {
            if (e.target.classList.contains('modal-close')) return;
            
            isDragging = true;
            initialX = e.clientX - (panel.offsetLeft || 0);
            initialY = e.clientY - (panel.offsetTop || 0);
            
            modalContent.style.position = 'absolute';
            modalContent.style.margin = '0';
            
            document.addEventListener('mousemove', dragPanel);
            document.addEventListener('mouseup', stopDrag);
            
            e.preventDefault();
        });
        
        const dragPanel = (e) => {
            if (!isDragging) return;
            
            currentX = e.clientX - initialX;
            currentY = e.clientY - initialY;
            
            const maxX = window.innerWidth - modalContent.offsetWidth;
            const maxY = window.innerHeight - modalContent.offsetHeight;
            
            currentX = Math.max(0, Math.min(currentX, maxX));
            currentY = Math.max(0, Math.min(currentY, maxY));
            
            modalContent.style.left = currentX + 'px';
            modalContent.style.top = currentY + 'px';
        };
        
        const stopDrag = () => {
            isDragging = false;
            document.removeEventListener('mousemove', dragPanel);
            document.removeEventListener('mouseup', stopDrag);
        };
    }
    
    /**
     * 更新材质控制面板中的值
     */
    updateMaterialPanelValues() {
        const pbrEnabled = document.getElementById('pbrEnabled');
        const pbrEnabledValue = document.getElementById('pbrEnabledValue');
        if (pbrEnabled) pbrEnabled.checked = this.pbrEnabled;
        if (pbrEnabledValue) pbrEnabledValue.textContent = this.pbrEnabled ? '启用' : '禁用';
        
        const normalMapEnabled = document.getElementById('normalMapEnabled');
        const normalMapEnabledValue = document.getElementById('normalMapEnabledValue');
        if (normalMapEnabled) normalMapEnabled.checked = this.normalMapEnabled;
        if (normalMapEnabledValue) normalMapEnabledValue.textContent = this.normalMapEnabled ? '启用' : '禁用';
        
        // 显示/隐藏相关参数
        const pbrParams = document.getElementById('pbrParams');
        const phongParams = document.getElementById('phongParams');
        if (pbrParams) pbrParams.style.display = this.pbrEnabled ? 'block' : 'none';
        if (phongParams) phongParams.style.display = this.pbrEnabled ? 'none' : 'block';
        
        // 获取目标模型的第一个材质作为参考值
        const meshes = this.getTargetMeshes();
        let sampleMaterial = null;
        if (meshes.length > 0 && meshes[0].material) {
            sampleMaterial = meshes[0].material;
        } else {
            // 如果没有目标模型，从所有模型中获取第一个
            this.scene.traverse((obj) => {
                if (obj.isMesh && obj.material && !sampleMaterial) {
                    sampleMaterial = obj.material;
                }
            });
        }
        
        // 如果没有找到材质，使用默认值
        if (!sampleMaterial) {
            // 设置默认值
            const materialColor = document.getElementById('materialColor');
            if (materialColor) materialColor.value = '#ffffff';
            
            const materialMetalness = document.getElementById('materialMetalness');
            const materialMetalnessValue = document.getElementById('materialMetalnessValue');
            if (materialMetalness) materialMetalness.value = '0.0';
            if (materialMetalnessValue) materialMetalnessValue.textContent = '0.0';
            
            const materialRoughness = document.getElementById('materialRoughness');
            const materialRoughnessValue = document.getElementById('materialRoughnessValue');
            if (materialRoughness) materialRoughness.value = '0.5';
            if (materialRoughnessValue) materialRoughnessValue.textContent = '0.5';
            
            const materialShininess = document.getElementById('materialShininess');
            const materialShininessValue = document.getElementById('materialShininessValue');
            if (materialShininess) materialShininess.value = '30';
            if (materialShininessValue) materialShininessValue.textContent = '30';
            
            const materialSpecular = document.getElementById('materialSpecular');
            if (materialSpecular) materialSpecular.value = '#111111';
            
            const normalScale = document.getElementById('normalScale');
            const normalScaleValue = document.getElementById('normalScaleValue');
            if (normalScale) normalScale.value = '1.0';
            if (normalScaleValue) normalScaleValue.textContent = '1.0';
            
            const aoMapIntensity = document.getElementById('aoMapIntensity');
            const aoMapIntensityValue = document.getElementById('aoMapIntensityValue');
            if (aoMapIntensity) aoMapIntensity.value = '1.0';
            if (aoMapIntensityValue) aoMapIntensityValue.textContent = '1.0';
            
            const materialOpacity = document.getElementById('materialOpacity');
            const materialOpacityValue = document.getElementById('materialOpacityValue');
            if (materialOpacity) materialOpacity.value = '1.0';
            if (materialOpacityValue) materialOpacityValue.textContent = '1.0';
            
            const materialEmissiveIntensity = document.getElementById('materialEmissiveIntensity');
            const materialEmissiveIntensityValue = document.getElementById('materialEmissiveIntensityValue');
            if (materialEmissiveIntensity) materialEmissiveIntensity.value = '0.0';
            if (materialEmissiveIntensityValue) materialEmissiveIntensityValue.textContent = '0.0';
            
            const materialEmissiveColor = document.getElementById('materialEmissiveColor');
            if (materialEmissiveColor) materialEmissiveColor.value = '#000000';
            
            const diffuseColorSpace = document.getElementById('diffuseColorSpace');
            if (diffuseColorSpace) diffuseColorSpace.value = 'SRGBColorSpace';
            
            const nonColorColorSpace = document.getElementById('nonColorColorSpace');
            if (nonColorColorSpace) nonColorColorSpace.value = 'LinearSRGBColorSpace';
            
            const rendererColorSpace = document.getElementById('rendererColorSpace');
            if (rendererColorSpace) rendererColorSpace.value = 'SRGBColorSpace';
            
            const gammaCorrection = document.getElementById('gammaCorrection');
            const gammaCorrectionValue = document.getElementById('gammaCorrectionValue');
            if (gammaCorrection) gammaCorrection.value = '2.2';
            if (gammaCorrectionValue) gammaCorrectionValue.textContent = '2.2';
            
            return; // 没有材质时直接返回
        }
        
        if (sampleMaterial) {
            // 基础颜色
            const materialColor = document.getElementById('materialColor');
            if (materialColor && sampleMaterial.color) {
                materialColor.value = '#' + sampleMaterial.color.getHexString();
            }
            
            // PBR参数
            if (sampleMaterial.isMeshStandardMaterial) {
                const materialMetalness = document.getElementById('materialMetalness');
                const materialMetalnessValue = document.getElementById('materialMetalnessValue');
                if (materialMetalness) materialMetalness.value = sampleMaterial.metalness || 0;
                if (materialMetalnessValue) materialMetalnessValue.textContent = (sampleMaterial.metalness || 0).toFixed(2);
                
                const materialRoughness = document.getElementById('materialRoughness');
                const materialRoughnessValue = document.getElementById('materialRoughnessValue');
                if (materialRoughness) materialRoughness.value = sampleMaterial.roughness || 0.5;
                if (materialRoughnessValue) materialRoughnessValue.textContent = (sampleMaterial.roughness || 0.5).toFixed(2);
            }
            
            // 传统材质参数
            if (sampleMaterial.isMeshPhongMaterial) {
                const materialShininess = document.getElementById('materialShininess');
                const materialShininessValue = document.getElementById('materialShininessValue');
                if (materialShininess) materialShininess.value = sampleMaterial.shininess || 30;
                if (materialShininessValue) materialShininessValue.textContent = (sampleMaterial.shininess || 30);
                
                const materialSpecular = document.getElementById('materialSpecular');
                if (materialSpecular && sampleMaterial.specular) {
                    materialSpecular.value = '#' + sampleMaterial.specular.getHexString();
                }
            }
            
            // 法线强度
            const normalScale = document.getElementById('normalScale');
            const normalScaleValue = document.getElementById('normalScaleValue');
            if (normalScale && sampleMaterial.normalScale) {
                const scale = sampleMaterial.normalScale.x || 1.0;
                normalScale.value = scale;
            }
            if (normalScaleValue) normalScaleValue.textContent = (sampleMaterial.normalScale?.x || 1.0).toFixed(1);
            
            // AO强度
            const aoMapIntensity = document.getElementById('aoMapIntensity');
            const aoMapIntensityValue = document.getElementById('aoMapIntensityValue');
            if (aoMapIntensity) aoMapIntensity.value = sampleMaterial.aoMapIntensity || 1.0;
            if (aoMapIntensityValue) aoMapIntensityValue.textContent = (sampleMaterial.aoMapIntensity || 1.0).toFixed(1);
            
            // 透明度
            const materialOpacity = document.getElementById('materialOpacity');
            const materialOpacityValue = document.getElementById('materialOpacityValue');
            if (materialOpacity) materialOpacity.value = sampleMaterial.opacity || 1.0;
            if (materialOpacityValue) materialOpacityValue.textContent = (sampleMaterial.opacity || 1.0).toFixed(2);
            
            // 自发光
            const materialEmissiveIntensity = document.getElementById('materialEmissiveIntensity');
            const materialEmissiveIntensityValue = document.getElementById('materialEmissiveIntensityValue');
            if (materialEmissiveIntensity && sampleMaterial.emissive) {
                const intensity = sampleMaterial.emissive.getHex() === 0 ? 0 : Math.max(sampleMaterial.emissive.r, sampleMaterial.emissive.g, sampleMaterial.emissive.b);
                materialEmissiveIntensity.value = intensity;
            }
            if (materialEmissiveIntensityValue) {
                const intensity = sampleMaterial.emissive ? Math.max(sampleMaterial.emissive.r || 0, sampleMaterial.emissive.g || 0, sampleMaterial.emissive.b || 0) : 0;
                materialEmissiveIntensityValue.textContent = intensity.toFixed(2);
            }
            
            const materialEmissiveColor = document.getElementById('materialEmissiveColor');
            if (materialEmissiveColor && sampleMaterial.emissive) {
                materialEmissiveColor.value = '#' + sampleMaterial.emissive.getHexString();
            }
            
            // 色彩空间设置
            const diffuseColorSpace = document.getElementById('diffuseColorSpace');
            const nonColorColorSpace = document.getElementById('nonColorColorSpace');
            const rendererColorSpace = document.getElementById('rendererColorSpace');
            
            if (diffuseColorSpace && sampleMaterial.map) {
                const currentSpace = sampleMaterial.map.colorSpace;
                if (currentSpace === THREE.SRGBColorSpace) {
                    diffuseColorSpace.value = 'SRGBColorSpace';
                } else if (currentSpace === THREE.LinearSRGBColorSpace) {
                    diffuseColorSpace.value = 'LinearSRGBColorSpace';
                }
            }
            
            if (nonColorColorSpace && sampleMaterial.normalMap) {
                const currentSpace = sampleMaterial.normalMap.colorSpace;
                if (currentSpace === THREE.SRGBColorSpace) {
                    nonColorColorSpace.value = 'SRGBColorSpace';
                } else if (currentSpace === THREE.LinearSRGBColorSpace) {
                    nonColorColorSpace.value = 'LinearSRGBColorSpace';
                }
            }
            
            if (rendererColorSpace && this.renderer) {
                const currentSpace = this.renderer.outputColorSpace;
                if (currentSpace === THREE.SRGBColorSpace) {
                    rendererColorSpace.value = 'SRGBColorSpace';
                } else if (currentSpace === THREE.LinearSRGBColorSpace) {
                    rendererColorSpace.value = 'LinearSRGBColorSpace';
                }
            }
            
            // 伽马值（从曝光值反推，或使用默认值）
            const gammaCorrection = document.getElementById('gammaCorrection');
            const gammaCorrectionValue = document.getElementById('gammaCorrectionValue');
            if (gammaCorrection && this.renderer) {
                // 从曝光值反推伽马（近似）
                const exposure = this.renderer.toneMappingExposure || 1.0;
                const gamma = 2.2 / exposure;
                gammaCorrection.value = Math.max(1.0, Math.min(2.5, gamma));
            }
            if (gammaCorrectionValue && gammaCorrection) {
                gammaCorrectionValue.textContent = parseFloat(gammaCorrection.value).toFixed(1);
            }
        }
    }
    
    /**
     * 应用材质设置到目标模型
     */
    applyMaterialSettingsToTarget() {
        const meshes = this.getTargetMeshes();
        meshes.forEach(obj => {
            if (obj.isMesh && obj.material) {
                const oldMaterial = obj.material;
                const newMaterial = this.createMaterial({
                    color: oldMaterial.color?.getHex() || 0xffffff,
                    side: oldMaterial.side || THREE.DoubleSide,
                    roughness: oldMaterial.roughness,
                    metalness: oldMaterial.metalness
                });
                
                // 复制所有贴图
                if (oldMaterial.map) newMaterial.map = oldMaterial.map;
                if (oldMaterial.normalMap && this.normalMapEnabled) newMaterial.normalMap = oldMaterial.normalMap;
                if (oldMaterial.roughnessMap) newMaterial.roughnessMap = oldMaterial.roughnessMap;
                if (oldMaterial.metalnessMap) newMaterial.metalnessMap = oldMaterial.metalnessMap;
                if (oldMaterial.aoMap) newMaterial.aoMap = oldMaterial.aoMap;
                if (oldMaterial.specularMap) newMaterial.specularMap = oldMaterial.specularMap;
                
                // 复制其他属性
                newMaterial.opacity = oldMaterial.opacity || 1.0;
                newMaterial.transparent = oldMaterial.transparent || false;
                newMaterial.emissive = oldMaterial.emissive ? oldMaterial.emissive.clone() : new THREE.Color(0x000000);
                if (oldMaterial.normalScale) newMaterial.normalScale = oldMaterial.normalScale.clone();
                if (oldMaterial.aoMapIntensity !== undefined) newMaterial.aoMapIntensity = oldMaterial.aoMapIntensity;
                
                // 如果是传统材质，复制shininess和specular
                if (!this.pbrEnabled && oldMaterial.isMeshPhongMaterial) {
                    if (newMaterial.isMeshPhongMaterial) {
                        newMaterial.shininess = oldMaterial.shininess || 30;
                        newMaterial.specular = oldMaterial.specular ? oldMaterial.specular.clone() : new THREE.Color(0x111111);
                    }
                }
                
                obj.material = newMaterial;
                obj.material.needsUpdate = true;
            }
        });
    }
    
    /**
     * 应用材质颜色到目标模型
     */
    applyMaterialColorToTarget(color) {
        const meshes = this.getTargetMeshes();
        meshes.forEach(obj => {
            if (obj.isMesh && obj.material) {
                obj.material.color.setHex(color);
                obj.material.needsUpdate = true;
            }
        });
    }
    
    /**
     * 应用材质属性到目标模型
     */
    applyMaterialPropertyToTarget(property, value) {
        const meshes = this.getTargetMeshes();
        meshes.forEach(obj => {
            if (obj.isMesh && obj.material) {
                if (obj.material[property] !== undefined) {
                    obj.material[property] = value;
                    obj.material.needsUpdate = true;
                }
            }
        });
    }
    
    /**
     * 应用法线强度到目标模型
     */
    applyNormalScaleToTarget(scale) {
        const meshes = this.getTargetMeshes();
        meshes.forEach(obj => {
            if (obj.isMesh && obj.material && obj.material.normalScale) {
                obj.material.normalScale.set(scale, scale);
                obj.material.needsUpdate = true;
            }
        });
    }
    
    /**
     * 应用自发光到目标模型
     */
    applyEmissiveToTarget(intensity, colorHex = null) {
        const meshes = this.getTargetMeshes();
        meshes.forEach(obj => {
            if (obj.isMesh && obj.material && obj.material.emissive) {
                if (colorHex !== null) {
                    obj.material.emissive.setHex(colorHex);
                }
                if (intensity > 0) {
                    obj.material.emissive.multiplyScalar(intensity);
                } else {
                    obj.material.emissive.setHex(0x000000);
                }
                obj.material.needsUpdate = true;
            }
        });
    }
    
    /**
     * 重置材质为默认值
     */
    resetMaterial() {
        console.log('🔄 开始重置材质为默认值...');
        
        // 重置全局设置
        this.pbrEnabled = true;
        this.normalMapEnabled = true;
        
        // 更新UI中的复选框
        const pbrEnabled = document.getElementById('pbrEnabled');
        const pbrEnabledValue = document.getElementById('pbrEnabledValue');
        if (pbrEnabled) pbrEnabled.checked = true;
        if (pbrEnabledValue) pbrEnabledValue.textContent = '启用';
        
        const normalMapEnabled = document.getElementById('normalMapEnabled');
        const normalMapEnabledValue = document.getElementById('normalMapEnabledValue');
        if (normalMapEnabled) normalMapEnabled.checked = true;
        if (normalMapEnabledValue) normalMapEnabledValue.textContent = '启用';
        
        // 显示/隐藏相关参数
        const pbrParams = document.getElementById('pbrParams');
        const phongParams = document.getElementById('phongParams');
        if (pbrParams) pbrParams.style.display = 'block';
        if (phongParams) phongParams.style.display = 'none';
        
        // 重置目标材质
        const meshes = this.getTargetMeshes();
        console.log(`📋 找到 ${meshes.length} 个目标模型`);
        
        if (meshes.length === 0) {
            // 如果没有目标模型，重置所有模型
            console.log('⚠️ 没有目标模型，重置所有模型');
            this.scene.traverse((obj) => {
                if (obj.isMesh && obj.material) {
                    this.resetSingleMaterial(obj);
                }
            });
        } else {
            meshes.forEach(obj => {
                if (obj.isMesh && obj.material) {
                    this.resetSingleMaterial(obj);
                }
            });
        }
        
        // 重置渲染器设置
        if (this.renderer) {
            this.renderer.toneMappingExposure = 1.0;
            if (this.renderer.outputColorSpace !== undefined) {
                this.renderer.outputColorSpace = THREE.SRGBColorSpace;
            }
        }
        
        // 更新面板值
        this.updateMaterialPanelValues();
        
        // 更新色彩空间下拉框
        const rendererColorSpace = document.getElementById('rendererColorSpace');
        if (rendererColorSpace) rendererColorSpace.value = 'SRGBColorSpace';
        
        const diffuseColorSpace = document.getElementById('diffuseColorSpace');
        if (diffuseColorSpace) diffuseColorSpace.value = 'SRGBColorSpace';
        
        const nonColorColorSpace = document.getElementById('nonColorColorSpace');
        if (nonColorColorSpace) nonColorColorSpace.value = 'LinearSRGBColorSpace';
        
        // 更新伽马值
        const gammaCorrection = document.getElementById('gammaCorrection');
        const gammaCorrectionValue = document.getElementById('gammaCorrectionValue');
        if (gammaCorrection) gammaCorrection.value = '2.2';
        if (gammaCorrectionValue) gammaCorrectionValue.textContent = '2.2';
        
        console.log('✅ 材质重置完成');
        this.showNotification('材质已重置为默认值', 'success');
    }
    
    /**
     * 重置单个模型的材质
     */
    resetSingleMaterial(obj) {
        if (!obj.isMesh || !obj.material) return;
        
        const oldMaterial = obj.material;
        const newMaterial = this.createMaterial({
            color: 0xffffff,
            side: THREE.DoubleSide
        });
        
        // 保留贴图
        if (oldMaterial.map) {
            newMaterial.map = oldMaterial.map;
            // 重置颜色贴图色彩空间
            if (newMaterial.map.colorSpace !== undefined) {
                newMaterial.map.colorSpace = THREE.SRGBColorSpace;
                newMaterial.map.needsUpdate = true;
            }
        }
        if (oldMaterial.normalMap) {
            newMaterial.normalMap = oldMaterial.normalMap;
            newMaterial.normalScale = new THREE.Vector2(1, 1);
            // 重置非颜色贴图色彩空间
            if (newMaterial.normalMap.colorSpace !== undefined) {
                newMaterial.normalMap.colorSpace = THREE.LinearSRGBColorSpace;
                newMaterial.normalMap.needsUpdate = true;
            }
        }
        if (oldMaterial.roughnessMap) {
            newMaterial.roughnessMap = oldMaterial.roughnessMap;
            if (newMaterial.roughnessMap.colorSpace !== undefined) {
                newMaterial.roughnessMap.colorSpace = THREE.LinearSRGBColorSpace;
                newMaterial.roughnessMap.needsUpdate = true;
            }
        }
        if (oldMaterial.metalnessMap) {
            newMaterial.metalnessMap = oldMaterial.metalnessMap;
            if (newMaterial.metalnessMap.colorSpace !== undefined) {
                newMaterial.metalnessMap.colorSpace = THREE.LinearSRGBColorSpace;
                newMaterial.metalnessMap.needsUpdate = true;
            }
        }
        if (oldMaterial.aoMap) {
            newMaterial.aoMap = oldMaterial.aoMap;
            newMaterial.aoMapIntensity = 1.0;
            if (newMaterial.aoMap.colorSpace !== undefined) {
                newMaterial.aoMap.colorSpace = THREE.LinearSRGBColorSpace;
                newMaterial.aoMap.needsUpdate = true;
            }
        }
        if (oldMaterial.specularMap) {
            newMaterial.specularMap = oldMaterial.specularMap;
            if (newMaterial.specularMap.colorSpace !== undefined) {
                newMaterial.specularMap.colorSpace = THREE.SRGBColorSpace;
                newMaterial.specularMap.needsUpdate = true;
            }
        }
        
        // 重置属性
        newMaterial.opacity = 1.0;
        newMaterial.transparent = false;
        newMaterial.emissive = new THREE.Color(0x000000);
        
        if (newMaterial.isMeshStandardMaterial) {
            newMaterial.roughness = 0.5;
            newMaterial.metalness = 0.0;
        } else if (newMaterial.isMeshPhongMaterial) {
            newMaterial.shininess = 30;
            newMaterial.specular = new THREE.Color(0x111111);
        }
        
        obj.material = newMaterial;
        obj.material.needsUpdate = true;
    }

    /**
     * 切换模型质量
     */
    toggleModelQuality(category, item) {
        if (!item.hasLowQuality || !item.hasHighQuality) {
            console.log('该物品只有一个质量版本');
            return;
        }

        const currentFile = item.file;
        const isCurrentlyHigh = currentFile.includes('_hi.obj');
        const isCurrentlyGame = currentFile.includes('_game.obj');
        const newFile = isCurrentlyHigh ? item.lowModel : item.highModel;
        
        let qualityType = '';
        if (isCurrentlyHigh) {
            qualityType = '高质量→低质量';
        } else if (isCurrentlyGame) {
            qualityType = '游戏模型→高质量';
        } else {
            qualityType = '低质量→高质量';
        }
        
        console.log(`切换模型质量: ${qualityType}`);
        
        // 更新物品的文件引用
        item.file = newFile;
        
        // 重新加载模型
        this.loadOBJModel(newFile, category);
        
        // 更新UI显示
        this.updateItemCardQuality(item);
    }

    /**
     * 更新物品卡片的质量显示
     */
    updateItemCardQuality(item) {
        const cards = document.querySelectorAll('.item-card');
        cards.forEach(card => {
            const itemName = card.querySelector('.item-name');
            if (itemName && itemName.textContent === item.name) {
                const qualityIndicator = card.querySelector('.quality-indicator');
                if (qualityIndicator) {
                    const isHighQuality = item.file.includes('_hi.obj');
                    const isGameModel = item.file.includes('_game.obj');
                    
                    if (isHighQuality) {
                        qualityIndicator.textContent = 'HD';
                        qualityIndicator.className = 'quality-indicator high';
                    } else if (isGameModel) {
                        qualityIndicator.textContent = 'GM';
                        qualityIndicator.className = 'quality-indicator game';
                    } else {
                        qualityIndicator.textContent = 'SD';
                        qualityIndicator.className = 'quality-indicator low';
                    }
                }
            }
        });
    }
}

// 当页面加载完成时初始化应用程序
document.addEventListener('DOMContentLoaded', () => {
    new FashionOutfitManager();
});

