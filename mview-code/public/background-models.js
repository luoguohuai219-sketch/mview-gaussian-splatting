// ==================== 背景模型功能 ====================

// 当前选中的场景分类和类型
let currentSceneCategory = ''; // 默认为空，表示"全部"
let currentSceneType = null;

// 场景分类与数据库分类的映射（将场景分类映射到数据库的category字段）
const sceneCategoryMapping = {
    'realistic': '真实场景',
    'movie': '影视场景',
    'anime': '动漫场景',
    'memorable': '纪念时刻',
    'cat': '猫猫场景',
    'dog': '狗狗场景',
    'pets': '其他宠物'
};

// 场景类型的默认数据（key 与后端分类名一致，与后台层级结构对应）
const sceneTypeData = {
    '真实场景': ['室内', '室外', '自然', '城市'],
    '影视场景': ['科幻', '古装', '现代', '西部', '恐怖'],
    '动漫场景': ['校园', '奇幻', '未来', '魔法'],
    '纪念时刻': ['结婚', '毕业', '聚会', '生日', '旅行', '节日'],
    '猫猫场景': ['室内', '户外', '玩具'],
    '狗狗场景': ['室内', '户外', '玩具'],
    '其他宠物': ['鸟类', '小动物', '水族', '其他']
};

// 切换背景模型选择面板（展开/收起）
async function toggleBackgroundModelPanel() {
    const panel = document.getElementById('backgroundModelPanel');
    if (panel) {
        const isExpanded = panel.classList.contains('expanded');
        
        if (isExpanded) {
            // 收起面板
            panel.classList.remove('expanded');
            document.body.classList.remove('background-model-expanded');
            localStorage.setItem('backgroundModelPanelExpanded', 'false');
        } else {
            // 展开面板
            panel.classList.add('expanded');
            document.body.classList.add('background-model-expanded');
            localStorage.setItem('backgroundModelPanelExpanded', 'true');
            
            // 初始化场景分类按钮（动态加载分类，加载完成后会自动加载模型）
            await initSceneCategoryButtons();
        }
    }
}

// 打开背景模型选择面板（兼容旧函数）
async function openBackgroundModelPanel() {
    const panel = document.getElementById('backgroundModelPanel');
    if (panel && !panel.classList.contains('expanded')) {
        await toggleBackgroundModelPanel();
    }
}

// 关闭背景模型选择面板（兼容旧函数）
async function closeBackgroundModelPanel() {
    const panel = document.getElementById('backgroundModelPanel');
    if (panel && panel.classList.contains('expanded')) {
        await toggleBackgroundModelPanel();
    }
}

// 初始化场景分类按钮（动态从后端加载分类）
async function initSceneCategoryButtons() {
    const categoriesContainer = document.getElementById('bgSceneCategories');
    if (!categoriesContainer) return;

    try {
        const token = localStorage.getItem('token');
        const headers = {};
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }

        // 从后端API加载分类列表
        const response = await fetch('/api/admin/background-models/categories?includeHidden=false', {
            headers
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        const categories = data.categories || [];

        // 清空现有按钮（包括硬编码的）
        categoriesContainer.innerHTML = '';

        // 添加"全部"分类按钮
        const allBtn = document.createElement('button');
        allBtn.className = 'bg-scene-category active';
        allBtn.textContent = '全部';
        allBtn.dataset.category = ''; // 空字符串表示"全部"
        allBtn.addEventListener('click', async () => {
            document.querySelectorAll('.bg-scene-category').forEach(b => b.classList.remove('active'));
            allBtn.classList.add('active');
            currentSceneCategory = '';
            currentSceneType = null;
            await loadBackgroundModelsList(true); // 加载所有模型
            await loadSceneTypes(''); // 加载类型为空
        });
        categoriesContainer.appendChild(allBtn);

        // 动态添加分类按钮
        categories.forEach(cat => {
            const btn = document.createElement('button');
            btn.className = 'bg-scene-category';
            btn.textContent = cat.name;
            btn.dataset.category = cat.name;
            btn.addEventListener('click', async () => {
                document.querySelectorAll('.bg-scene-category').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                currentSceneCategory = cat.name;
                currentSceneType = null;
                await loadBackgroundModelsList(true); // 强制刷新，按分类筛选
                await loadSceneTypes(cat.name);
            });
            categoriesContainer.appendChild(btn);
        });

        // 如果没有分类，只显示"全部"按钮，并自动加载所有模型
        if (categories.length === 0) {
            console.log('⚠️ 没有找到分类，显示"全部"');
            await loadBackgroundModelsList(true);
        } else {
            // 默认选中第一个分类（如果存在）
            const firstCategoryBtn = categoriesContainer.querySelector('.bg-scene-category[data-category]:not([data-category=""])');
            if (firstCategoryBtn) {
                firstCategoryBtn.click();
            }
        }

        console.log(`✅ 场景分类已加载，共 ${categories.length} 个分类`);
    } catch (error) {
        console.error('加载场景分类失败:', error);
        // 如果加载失败，保留硬编码的按钮作为后备方案
        if (categoriesContainer.children.length === 0) {
            categoriesContainer.innerHTML = `
                <button class="bg-scene-category active" data-category="">全部</button>
            `;
            // 重新绑定事件
            const fallbackBtns = categoriesContainer.querySelectorAll('.bg-scene-category');
            fallbackBtns.forEach(btn => {
                btn.addEventListener('click', async () => {
                    document.querySelectorAll('.bg-scene-category').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    currentSceneCategory = btn.dataset.category || '';
                    currentSceneType = null;
                    await loadBackgroundModelsList(true);
                    await loadSceneTypes(currentSceneCategory);
                });
            });
        }
        showNotification('加载场景分类失败: ' + error.message, 'error');
    }
}

// 加载场景类型列表
async function loadSceneTypes(category) {
    const typesContainer = document.getElementById('bgSceneTypes');
    if (!typesContainer) return;
    
    // 清空当前类型
    typesContainer.innerHTML = '';
    
    // 如果分类为空，不显示类型（因为类型是基于分类的）
    if (!category || category === '') {
        typesContainer.innerHTML = '<div style="text-align: center; color: rgba(255,255,255,0.5); padding: 1rem;">请先选择分类</div>';
        return;
    }
    
    // 获取该分类对应的类型列表（保留硬编码的类型数据作为后备）
    const types = sceneTypeData[category] || [];
    
    // 添加"全部"选项
    const allBtn = document.createElement('button');
    allBtn.className = 'bg-scene-type active';
    allBtn.textContent = '全部';
    allBtn.dataset.type = '';
    allBtn.addEventListener('click', async () => {
        document.querySelectorAll('.bg-scene-type').forEach(b => b.classList.remove('active'));
        allBtn.classList.add('active');
        currentSceneType = null;
        await renderBackgroundModelsGrid();
    });
    typesContainer.appendChild(allBtn);
    
    // 添加类型按钮
    types.forEach(type => {
        const typeBtn = document.createElement('button');
        typeBtn.className = 'bg-scene-type';
        typeBtn.textContent = type;
        typeBtn.dataset.type = type;
        typeBtn.addEventListener('click', async () => {
            document.querySelectorAll('.bg-scene-type').forEach(b => b.classList.remove('active'));
            typeBtn.classList.add('active');
            currentSceneType = type;
            await renderBackgroundModelsGrid();
        });
        typesContainer.appendChild(typeBtn);
    });
    
    // 默认选中第一个子分类（参考项目逻辑）
    if (types.length > 0) {
        const firstBtn = typesContainer.querySelector('.bg-scene-type[data-type]');
        if (firstBtn) {
            firstBtn.click(); // 触发点击事件，会自动加载对应的场景模型
        }
    } else {
        // 如果没有类型，直接加载全部模型
        await renderBackgroundModelsGrid();
    }
}

// 加载背景模型列表（改进：支持刷新，添加缓存控制）
async function loadBackgroundModelsList(forceRefresh = false) {
    try {
        const token = localStorage.getItem('token');
        const headers = {};
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        // 直接使用当前分类名称（不再需要映射）
        // 如果 currentSceneCategory 为空，加载所有模型
        let url = '/api/admin/background-models';
        if (currentSceneCategory && currentSceneCategory !== '') {
            url += `?category=${encodeURIComponent(currentSceneCategory)}`;
        }
        
        // 如果需要强制刷新，添加时间戳防止缓存
        if (forceRefresh) {
            url += (url.includes('?') ? '&' : '?') + '_t=' + Date.now();
        }
        
        const response = await fetch(url, { 
            headers,
            cache: forceRefresh ? 'no-cache' : 'default'
        });
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const data = await response.json();
        
        if (data.models) {
            backgroundModelsList = data.models;
            await renderBackgroundModelsGrid();
            console.log(`✅ 背景模型列表已加载，共 ${data.models.length} 个模型`);
        } else {
            console.warn('API返回数据格式异常:', data);
            backgroundModelsList = [];
            await renderBackgroundModelsGrid();
        }
    } catch (error) {
        console.error('加载背景模型列表失败:', error);
        showNotification('加载背景模型列表失败: ' + error.message, 'error');
    }
}

// 渲染背景模型网格
async function renderBackgroundModelsGrid() {
    const grid = document.getElementById('backgroundModelsGrid');
    if (!grid) return;
    
    // 筛选模型（根据当前场景类型）- 参考项目的筛选逻辑
    let filteredModels = backgroundModelsList || [];
    if (currentSceneType && currentSceneType !== '') {
        // 如果模型数据中有subcategory字段，根据它进行筛选
        // 如果没有subcategory字段，可以根据模型的category或其他字段筛选
        // 或者根据模型名称包含的类型关键词进行筛选
        filteredModels = filteredModels.filter(model => {
            // 优先使用subcategory字段
            if (model.subcategory) {
                return model.subcategory === currentSceneType;
            }
            // 如果没有subcategory，尝试从category中匹配
            if (model.category && model.category.includes(currentSceneType)) {
                return true;
            }
            // 如果都没有，返回true显示所有（保持向后兼容）
            return true;
        });
    }
    
    // 清空网格
    grid.innerHTML = '';
    
    if (filteredModels.length === 0) {
        grid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: rgba(255,255,255,0.5); padding: 2rem;">暂无背景模型</div>';
        updateCurrentBackgroundModelsList();
        return;
    }
    
    // 生成卡片
    filteredModels.forEach(model => {
        const card = document.createElement('div');
        card.className = 'bg-model-card';
        
        // 检查模型是否已加载
        const isLoaded = backgroundModels.find(bg => bg.userData.backgroundModelId === model.id) !== undefined;
        
        // 创建预览区域
        const previewDiv = document.createElement('div');
        previewDiv.className = 'bg-model-preview';
        
        if (model.thumbnailUrl) {
            const img = document.createElement('img');
            img.src = model.thumbnailUrl;
            img.alt = model.name;
            img.onerror = () => {
                previewDiv.innerHTML = '<div class="bg-model-icon">🎬</div>';
            };
            previewDiv.appendChild(img);
        } else {
            previewDiv.innerHTML = '<div class="bg-model-icon">🎬</div>';
        }
        
        // 创建状态标签
        const statusDiv = document.createElement('div');
        statusDiv.className = `bg-model-status ${isLoaded ? 'loaded' : 'not-loaded'}`;
        statusDiv.textContent = isLoaded ? '已加载' : '未加载';
        
        // 创建操作按钮
        const actionDiv = document.createElement('div');
        actionDiv.className = `bg-model-action ${isLoaded ? 'remove' : 'add'}`;
        actionDiv.textContent = isLoaded ? '✕' : '+';
        actionDiv.title = isLoaded ? '移除背景模型' : '加载背景模型';
        
        // 创建名称
        const nameDiv = document.createElement('div');
        nameDiv.className = 'bg-model-name';
        nameDiv.textContent = model.name;
        
        // 组装卡片
        card.appendChild(actionDiv);
        card.appendChild(previewDiv);
        card.appendChild(nameDiv);
        card.appendChild(statusDiv);
        
        // 添加点击事件（参考项目逻辑：点击操作按钮执行操作，点击其他地方触发加载/控制）
        card.addEventListener('click', async (e) => {
            console.log('📦 背景模型卡片被点击:', {
                modelId: model.id,
                modelName: model.name,
                target: e.target.className,
                isActionButton: e.target.classList.contains('bg-model-action'),
                isLoaded: isLoaded
            });
            
            // 如果点击的是操作按钮，执行加载/移除操作（参考项目的item-action逻辑）
            if (e.target.classList.contains('bg-model-action')) {
                e.stopPropagation();
                const action = e.target.classList.contains('add') ? 'add' : 'remove';
                console.log('🔘 操作按钮被点击，执行操作:', action);
                if (action === 'add') {
                    console.log('➕ 开始加载背景模型:', model.id);
                    await loadBackgroundModel(model.id);
                } else if (action === 'remove') {
                    console.log('➖ 开始移除背景模型:', model.id);
                    removeBackgroundModel(model.id);
                }
            } else {
                // 点击其他地方：已加载的打开控制面板，未加载的直接加载（参考项目是预览，我们这里改为直接加载）
                if (isLoaded) {
                    console.log('🎛️ 打开背景模型控制面板:', model.id);
                    openBackgroundModelControlPanel(model.id);
                } else {
                    console.log('➕ 点击卡片，开始加载背景模型:', model.id);
                    await loadBackgroundModel(model.id);
                }
            }
        });
        
        grid.appendChild(card);
    });
    
    // 更新当前背景模型列表
    updateCurrentBackgroundModelsList();
}

// 加载背景模型
async function loadBackgroundModel(backgroundModelId) {
    // 从全局作用域获取 scene（由 obj_viewer.html 暴露）
    const scene = window.scene;
    
    console.log('🚀 loadBackgroundModel 被调用:', {
        backgroundModelId,
        backgroundModelsListLength: backgroundModelsList?.length || 0,
        hasScene: !!scene,
        sceneType: scene ? scene.constructor.name : 'undefined'
    });
    
    if (!scene) {
        console.error('❌ Scene 未初始化，无法加载背景模型');
        if (typeof showNotification === 'function') {
            showNotification('场景未初始化，请稍候再试', 'error');
        }
        return;
    }
    
    try {
        if (typeof showLoading === 'function') {
            showLoading(true);
        }
        
        // 查找模型信息
        const modelInfo = backgroundModelsList.find(m => m.id === backgroundModelId);
        console.log('🔍 查找模型信息:', {
            found: !!modelInfo,
            modelInfo: modelInfo ? { id: modelInfo.id, name: modelInfo.name, url: modelInfo.url } : null
        });
        
        if (!modelInfo || !modelInfo.url) {
            console.error('❌ 背景模型信息无效:', { modelInfo, backgroundModelId });
            if (typeof showNotification === 'function') {
                showNotification('背景模型信息无效', 'error');
            }
            if (typeof showLoading === 'function') {
                showLoading(false);
            }
            return;
        }
        
        // 检查是否已经加载
        if (backgroundModels.find(bg => bg.userData.backgroundModelId === backgroundModelId)) {
            showNotification('背景模型已加载', 'info');
            showLoading(false);
            return;
        }
        
        // 使用OBJLoader加载模型
        const loader = new THREE.OBJLoader();
        
        loader.load(
            modelInfo.url,
            (object) => {
                // 设置材质
                object.traverse((child) => {
                    if (child.isMesh) {
                        const material = new THREE.MeshStandardMaterial({
                            color: 0xffffff
                        });
                        child.material = material;
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });
                
                // 标记为背景模型
                object.userData.isBackgroundModel = true;
                object.userData.backgroundModelId = backgroundModelId;
                object.userData.name = modelInfo.name;
                
                // 设置默认位置（在后方）
                object.position.set(0, -1, -5);
                
                // 添加到场景
                scene.add(object);
                
                // 保存到数组
                backgroundModels.push(object);
                
                // 更新UI
                updateCurrentBackgroundModelsList();
                updateBackgroundModelControlSelect();
                
                // 刷新背景模型网格，更新加载状态
                renderBackgroundModelsGrid().catch(err => {
                    console.error('刷新背景模型网格失败:', err);
                });
                
                showLoading(false);
                showNotification(`背景模型"${modelInfo.name}"加载成功`, 'success');
            },
            (progress) => {
                console.log('加载进度:', progress);
            },
            (error) => {
                console.error('加载背景模型失败:', error);
                console.error('模型信息:', modelInfo);
                console.error('模型URL:', modelInfo?.url);
                showLoading(false);
                const errorMsg = error.message || '未知错误';
                showNotification(`加载背景模型失败: ${errorMsg}。请检查模型URL是否有效。`, 'error');
            }
        );
    } catch (error) {
        console.error('加载背景模型失败:', error);
        showLoading(false);
        showNotification('加载背景模型失败: ' + error.message, 'error');
    }
}

// 移除背景模型
function removeBackgroundModel(backgroundModelId) {
    // 从全局作用域获取 scene（由 obj_viewer.html 暴露）
    const scene = window.scene;
    
    if (!scene) {
        console.error('❌ Scene 未初始化，无法移除背景模型');
        return;
    }
    
    const index = backgroundModels.findIndex(bg => bg.userData.backgroundModelId === backgroundModelId);
    if (index === -1) return;
    
    const bgModel = backgroundModels[index];
    scene.remove(bgModel);
    
    // 清理资源
    bgModel.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
            if (Array.isArray(child.material)) {
                child.material.forEach(mat => mat.dispose());
            } else {
                child.material.dispose();
            }
        }
    });
    
    backgroundModels.splice(index, 1);
    
    // 更新UI
    updateCurrentBackgroundModelsList();
    updateBackgroundModelControlSelect();
    
    // 刷新背景模型网格，更新加载状态
    renderBackgroundModelsGrid().catch(err => {
        console.error('刷新背景模型网格失败:', err);
    });
    
    showNotification('背景模型已移除', 'success');
}

// 更新当前背景模型列表
function updateCurrentBackgroundModelsList() {
    const list = document.getElementById('currentBackgroundModelsList');
    if (!list) return;
    
    if (backgroundModels.length === 0) {
        list.innerHTML = '<p style="color: #999; text-align: center; padding: 1rem;">暂无背景模型</p>';
        return;
    }
    
    list.innerHTML = backgroundModels.map(bg => `
        <div class="current-background-model-item">
            <div class="model-info">
                <div class="model-name">${bg.userData.name || '背景模型'}</div>
            </div>
            <div class="model-controls">
                <button class="btn btn-small" onclick="openBackgroundModelControlPanel(${bg.userData.backgroundModelId})">控制</button>
                <button class="btn btn-small btn-warning" onclick="removeBackgroundModel(${bg.userData.backgroundModelId})">移除</button>
            </div>
        </div>
    `).join('');
}

// 更新背景模型控制选择框
function updateBackgroundModelControlSelect() {
    const select = document.getElementById('selectBackgroundModelForControl');
    if (!select) return;
    
    select.innerHTML = '<option value="">请选择背景模型</option>';
    backgroundModels.forEach(bg => {
        const option = document.createElement('option');
        option.value = bg.userData.backgroundModelId;
        option.textContent = bg.userData.name || '背景模型';
        select.appendChild(option);
    });
}

// 打开背景模型控制面板
function openBackgroundModelControlPanel(backgroundModelId) {
    const panel = document.getElementById('backgroundModelControlPanel');
    if (panel) {
        panel.classList.remove('hidden');
        
        if (backgroundModelId) {
            // 如果指定了ID，直接选择
            const select = document.getElementById('selectBackgroundModelForControl');
            if (select) {
                select.value = backgroundModelId;
                selectBackgroundModelForControl();
            }
        }
    }
}

// 关闭背景模型控制面板
function closeBackgroundModelControlPanel() {
    const panel = document.getElementById('backgroundModelControlPanel');
    if (panel) {
        panel.classList.add('hidden');
        currentSelectedBackgroundModel = null;
    }
}

// 选择背景模型进行控制
function selectBackgroundModelForControl() {
    const select = document.getElementById('selectBackgroundModelForControl');
    if (!select) return;
    
    const selectedId = parseInt(select.value);
    if (!selectedId) {
        currentSelectedBackgroundModel = null;
        return;
    }
    
    const bgModel = backgroundModels.find(bg => bg.userData.backgroundModelId === selectedId);
    if (bgModel) {
        currentSelectedBackgroundModel = bgModel;
        updateBackgroundModelControlValues();
    }
}

// 更新背景模型控制值
function updateBackgroundModelControlValues() {
    if (!currentSelectedBackgroundModel) return;
    
    const posX = document.getElementById('bgModelPosX');
    const posY = document.getElementById('bgModelPosY');
    const posZ = document.getElementById('bgModelPosZ');
    const rotX = document.getElementById('bgModelRotX');
    const rotY = document.getElementById('bgModelRotY');
    const rotZ = document.getElementById('bgModelRotZ');
    const scaleX = document.getElementById('bgModelScaleX');
    const scaleY = document.getElementById('bgModelScaleY');
    const scaleZ = document.getElementById('bgModelScaleZ');
    
    if (posX) posX.value = currentSelectedBackgroundModel.position.x;
    if (posY) posY.value = currentSelectedBackgroundModel.position.y;
    if (posZ) posZ.value = currentSelectedBackgroundModel.position.z;
    if (rotX) rotX.value = (currentSelectedBackgroundModel.rotation.x * 180 / Math.PI).toFixed(0);
    if (rotY) rotY.value = (currentSelectedBackgroundModel.rotation.y * 180 / Math.PI).toFixed(0);
    if (rotZ) rotZ.value = (currentSelectedBackgroundModel.rotation.z * 180 / Math.PI).toFixed(0);
    if (scaleX) scaleX.value = currentSelectedBackgroundModel.scale.x;
    if (scaleY) scaleY.value = currentSelectedBackgroundModel.scale.y;
    if (scaleZ) scaleZ.value = currentSelectedBackgroundModel.scale.z;
}

// 调整背景模型变换
function adjustBackgroundModelTransform(type, delta) {
    if (!currentSelectedBackgroundModel) return;
    
    const posX = document.getElementById('bgModelPosX');
    const posY = document.getElementById('bgModelPosY');
    const posZ = document.getElementById('bgModelPosZ');
    const rotX = document.getElementById('bgModelRotX');
    const rotY = document.getElementById('bgModelRotY');
    const rotZ = document.getElementById('bgModelRotZ');
    const scaleX = document.getElementById('bgModelScaleX');
    const scaleY = document.getElementById('bgModelScaleY');
    const scaleZ = document.getElementById('bgModelScaleZ');
    
    switch (type) {
        case 'posX':
            if (posX) {
                posX.value = (parseFloat(posX.value) + delta).toFixed(1);
                currentSelectedBackgroundModel.position.x = parseFloat(posX.value);
            }
            break;
        case 'posY':
            if (posY) {
                posY.value = (parseFloat(posY.value) + delta).toFixed(1);
                currentSelectedBackgroundModel.position.y = parseFloat(posY.value);
            }
            break;
        case 'posZ':
            if (posZ) {
                posZ.value = (parseFloat(posZ.value) + delta).toFixed(1);
                currentSelectedBackgroundModel.position.z = parseFloat(posZ.value);
            }
            break;
        case 'rotX':
            if (rotX) {
                const newValue = parseInt(rotX.value) + delta;
                rotX.value = newValue;
                currentSelectedBackgroundModel.rotation.x = newValue * Math.PI / 180;
            }
            break;
        case 'rotY':
            if (rotY) {
                const newValue = parseInt(rotY.value) + delta;
                rotY.value = newValue;
                currentSelectedBackgroundModel.rotation.y = newValue * Math.PI / 180;
            }
            break;
        case 'rotZ':
            if (rotZ) {
                const newValue = parseInt(rotZ.value) + delta;
                rotZ.value = newValue;
                currentSelectedBackgroundModel.rotation.z = newValue * Math.PI / 180;
            }
            break;
        case 'scaleX':
            if (scaleX) {
                const newValue = Math.max(0.1, parseFloat(scaleX.value) + delta);
                scaleX.value = newValue.toFixed(1);
                currentSelectedBackgroundModel.scale.x = newValue;
            }
            break;
        case 'scaleY':
            if (scaleY) {
                const newValue = Math.max(0.1, parseFloat(scaleY.value) + delta);
                scaleY.value = newValue.toFixed(1);
                currentSelectedBackgroundModel.scale.y = newValue;
            }
            break;
        case 'scaleZ':
            if (scaleZ) {
                const newValue = Math.max(0.1, parseFloat(scaleZ.value) + delta);
                scaleZ.value = newValue.toFixed(1);
                currentSelectedBackgroundModel.scale.z = newValue;
            }
            break;
    }
}

// 初始化背景模型面板
function initBackgroundModelPanel() {
    // 关闭按钮
    const closeBtn = document.getElementById('closeBackgroundModelPanel');
    if (closeBtn) {
        closeBtn.addEventListener('click', closeBackgroundModelPanel);
    }
    const closeBtn2 = document.getElementById('closeBackgroundModelPanelBtn');
    if (closeBtn2) {
        closeBtn2.addEventListener('click', closeBackgroundModelPanel);
    }
    
    // 背景模型控制面板
    const closeControlBtn = document.getElementById('closeBackgroundModelControlPanel');
    if (closeControlBtn) {
        closeControlBtn.addEventListener('click', closeBackgroundModelControlPanel);
    }
    const closeControlBtn2 = document.getElementById('closeBackgroundModelControlPanelBtn');
    if (closeControlBtn2) {
        closeControlBtn2.addEventListener('click', closeBackgroundModelControlPanel);
    }
    
    // 选择背景模型下拉框
    const select = document.getElementById('selectBackgroundModelForControl');
    if (select) {
        select.addEventListener('change', selectBackgroundModelForControl);
    }
    
    // 位置、旋转、缩放输入框变化监听
    ['bgModelPosX', 'bgModelPosY', 'bgModelPosZ', 'bgModelRotX', 'bgModelRotY', 'bgModelRotZ', 'bgModelScaleX', 'bgModelScaleY', 'bgModelScaleZ'].forEach(id => {
        const input = document.getElementById(id);
        if (input) {
            input.addEventListener('input', () => {
                if (!currentSelectedBackgroundModel) return;
                
                const posX = document.getElementById('bgModelPosX');
                const posY = document.getElementById('bgModelPosY');
                const posZ = document.getElementById('bgModelPosZ');
                const rotX = document.getElementById('bgModelRotX');
                const rotY = document.getElementById('bgModelRotY');
                const rotZ = document.getElementById('bgModelRotZ');
                const scaleX = document.getElementById('bgModelScaleX');
                const scaleY = document.getElementById('bgModelScaleY');
                const scaleZ = document.getElementById('bgModelScaleZ');
                
                if (posX && posY && posZ) {
                    currentSelectedBackgroundModel.position.set(
                        parseFloat(posX.value) || 0,
                        parseFloat(posY.value) || 0,
                        parseFloat(posZ.value) || 0
                    );
                }
                
                if (rotX && rotY && rotZ) {
                    currentSelectedBackgroundModel.rotation.set(
                        (parseFloat(rotX.value) || 0) * Math.PI / 180,
                        (parseFloat(rotY.value) || 0) * Math.PI / 180,
                        (parseFloat(rotZ.value) || 0) * Math.PI / 180
                    );
                }
                
                if (scaleX && scaleY && scaleZ) {
                    currentSelectedBackgroundModel.scale.set(
                        Math.max(0.1, parseFloat(scaleX.value) || 1),
                        Math.max(0.1, parseFloat(scaleY.value) || 1),
                        Math.max(0.1, parseFloat(scaleZ.value) || 1)
                    );
                }
            });
        }
    });
    
    // 移除背景模型按钮
    const removeBtn = document.getElementById('removeBackgroundModelBtn');
    if (removeBtn) {
        removeBtn.addEventListener('click', () => {
            if (currentSelectedBackgroundModel) {
                removeBackgroundModel(currentSelectedBackgroundModel.userData.backgroundModelId);
                closeBackgroundModelControlPanel();
            }
        });
    }
}

// ==================== 组合管理功能 ====================

// 打开组合管理面板
function openCompositionPanel() {
    const panel = document.getElementById('compositionPanel');
    if (panel) {
        panel.classList.remove('hidden');
        loadCompositionsList();
    }
}

// 关闭组合管理面板
function closeCompositionPanel() {
    const panel = document.getElementById('compositionPanel');
    if (panel) {
        panel.classList.add('hidden');
    }
}

// 加载组合列表
async function loadCompositionsList() {
    if (!assetId) {
        showNotification('无法加载组合：缺少资产ID', 'error');
        return;
    }
    
    try {
        const token = localStorage.getItem('token');
        const headers = {};
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        const response = await fetch(`/api/assets/${assetId}/compositions`, { headers });
        const data = await response.json();
        
        if (data.compositions) {
            const select = document.getElementById('loadCompositionSelect');
            if (select) {
                select.innerHTML = '<option value="">请选择组合</option>';
                data.compositions.forEach(comp => {
                    const option = document.createElement('option');
                    option.value = comp.id;
                    option.textContent = `${comp.name}${comp.is_default ? ' (默认)' : ''}`;
                    select.appendChild(option);
                });
            }
        }
    } catch (error) {
        console.error('加载组合列表失败:', error);
        showNotification('加载组合列表失败: ' + error.message, 'error');
    }
}

// 保存组合（简化版：直接保存为资产，显示在资产列表中）
async function saveComposition() {
    // 检查是否有背景模型
    if (!backgroundModels || backgroundModels.length === 0) {
        showNotification('请先添加背景模型再保存组合', 'warning');
        return;
    }
    
    // 弹出命名对话框
    const compositionName = prompt('请输入组合名称：');
    if (!compositionName || !compositionName.trim()) {
        return; // 用户取消或未输入
    }
    
    // 构建组合数据
    const compositionData = {
        mainModel: {
            assetId: parseInt(assetId),
            name: fileName,
            position: model ? {
                x: model.position.x,
                y: model.position.y,
                z: model.position.z
            } : { x: 0, y: 0, z: 0 },
            rotation: model ? {
                x: model.rotation.x,
                y: model.rotation.y,
                z: model.rotation.z
            } : { x: 0, y: 0, z: 0 },
            scale: model ? {
                x: model.scale.x,
                y: model.scale.y,
                z: model.scale.z
            } : { x: 1, y: 1, z: 1 }
        },
        backgroundModels: backgroundModels.map(bg => ({
            backgroundModelId: bg.userData.backgroundModelId,
            name: bg.userData.name,
            position: {
                x: bg.position.x,
                y: bg.position.y,
                z: bg.position.z
            },
            rotation: {
                x: bg.rotation.x,
                y: bg.rotation.y,
                z: bg.rotation.z
            },
            scale: {
                x: bg.scale.x,
                y: bg.scale.y,
                z: bg.scale.z
            }
        }))
    };
    
    try {
        // 统一获取token（支持两种key）
        const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
        const headers = {
            'Content-Type': 'application/json'
        };
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        if (!token) {
            showNotification('请先登录后再保存组合', 'error');
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'REQUIRE_LOGIN' }, '*');
            }
            return;
        }
        
        console.log('💾 保存组合为资产:', compositionName);
        
        // 使用新的 API 端点，将组合保存为资产
        const response = await fetch('/api/compositions/save-as-asset', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify({
                name: compositionName.trim(),
                compositionData: compositionData
            })
        });
        
        console.log('API响应状态:', response.status);
        
        if (response.status === 401) {
            showNotification('登录已过期，请重新登录', 'error');
            localStorage.removeItem('auth_token');
            localStorage.removeItem('token');
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'REQUIRE_LOGIN' }, '*');
            }
            return;
        }
        
        const data = await response.json();
        
        if (!response.ok) {
            throw new Error(data.message || data.error || `HTTP ${response.status}`);
        }
        
        if (data.success) {
            showNotification('组合保存成功！已添加到资产库', 'success');
            // 通知父窗口刷新资产列表
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'COMPOSITION_SAVED' }, '*');
            }
        } else {
            showNotification('保存组合失败: ' + (data.message || '未知错误'), 'error');
        }
    } catch (error) {
        console.error('保存组合失败:', error);
        showNotification('保存组合失败: ' + error.message, 'error');
    }
}

// 另存为新组合（已废弃，使用 saveComposition 代替）
async function saveAsComposition() {
    await saveComposition();
}

// 加载组合（已废弃）
async function loadComposition() {
    showNotification('该功能已更新：组合现在直接保存为资产，可在资产列表中查看', 'info');
}

// 删除组合（已废弃）
async function deleteComposition() {
    showNotification('该功能已更新：组合现在直接保存为资产，可在资产列表中删除', 'info');
}

// 初始化组合管理面板（简化版：只绑定保存按钮）
function initCompositionPanel() {
    // 保存组合按钮（现在在工具栏中）
    const saveBtn = document.getElementById('saveCompositionBtn');
    if (saveBtn) {
        saveBtn.addEventListener('click', saveComposition);
        console.log('✅ 保存组合按钮已绑定');
    } else {
        console.warn('⚠️ 未找到保存组合按钮');
    }
}

// 页面加载时尝试加载默认组合
async function loadDefaultComposition() {
    if (!assetId) return;
    
    try {
        const token = localStorage.getItem('token');
        const headers = {};
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        const response = await fetch(`/api/assets/${assetId}/compositions/default`, { headers });
        const data = await response.json();
        
        if (data.composition) {
            // 延迟加载，确保模型已加载完成
            setTimeout(() => {
                const select = document.getElementById('loadCompositionSelect');
                if (select) {
                    select.value = data.composition.id;
                    loadComposition();
                }
            }, 1000);
        }
    } catch (error) {
        console.log('加载默认组合失败（可能没有默认组合）:', error.message);
    }
}

// 刷新背景模型列表（供刷新按钮调用）
async function refreshBackgroundModelsList() {
    console.log('🔄 刷新背景模型列表...');
    if (typeof showNotification === 'function') {
        showNotification('正在刷新背景模型列表...', 'info');
    }
    await loadBackgroundModelsList(true); // 强制刷新
    if (typeof showNotification === 'function') {
        showNotification('背景模型列表已刷新', 'success');
    }
}

// 确保函数在全局作用域可用
// 从URL参数加载组合（用于组合类型资产）
async function loadCompositionFromURL() {
    // 从全局作用域获取 scene（由 obj_viewer.html 暴露）
    const scene = window.scene;
    
    if (!scene) {
        console.error('❌ Scene 未初始化，无法加载组合');
        return;
    }
    
    if (!window.compositionData || !window.compositionData.backgroundModels) {
        console.log('没有组合数据需要加载');
        return;
    }
    
    console.log('开始加载组合:', window.compositionData);
    
    try {
        // 确保背景模型列表已加载
        if (!backgroundModelsList || backgroundModelsList.length === 0) {
            console.log('背景模型列表为空，先加载列表...');
            await loadBackgroundModelsList(true);
        }
        
        // 加载所有背景模型
        for (const bgModelData of window.compositionData.backgroundModels) {
            const backgroundModelId = bgModelData.backgroundModelId;
            
            // 查找背景模型信息
            let modelInfo = backgroundModelsList.find(m => m.id === backgroundModelId);
            if (!modelInfo) {
                // 如果列表中没有，尝试从API获取
                try {
                    const token = localStorage.getItem('token');
                    const headers = {};
                    if (token) {
                        headers['Authorization'] = `Bearer ${token}`;
                    }
                    const response = await fetch('/api/admin/background-models', { headers });
                    if (response.ok) {
                        const data = await response.json();
                        backgroundModelsList = data.models || [];
                        modelInfo = backgroundModelsList.find(m => m.id === backgroundModelId);
                    }
                } catch (err) {
                    console.error('获取背景模型列表失败:', err);
                }
            }
            
            if (!modelInfo || !modelInfo.url) {
                console.warn('背景模型信息无效:', backgroundModelId);
                continue;
            }
            
            // 使用OBJLoader加载模型
            const loader = new THREE.OBJLoader();
            await new Promise((resolve, reject) => {
                loader.load(
                    modelInfo.url,
                    (object) => {
                        // 设置材质
                        object.traverse((child) => {
                            if (child.isMesh) {
                                const material = new THREE.MeshStandardMaterial({
                                    color: 0xffffff
                                });
                                child.material = material;
                                child.castShadow = true;
                                child.receiveShadow = true;
                            }
                        });
                        
                        // 标记为背景模型
                        object.userData.isBackgroundModel = true;
                        object.userData.backgroundModelId = backgroundModelId;
                        object.userData.name = modelInfo.name;
                        
                        // 应用保存的变换
                        object.position.set(
                            bgModelData.position.x,
                            bgModelData.position.y,
                            bgModelData.position.z
                        );
                        object.rotation.set(
                            bgModelData.rotation.x,
                            bgModelData.rotation.y,
                            bgModelData.rotation.z
                        );
                        object.scale.set(
                            bgModelData.scale.x,
                            bgModelData.scale.y,
                            bgModelData.scale.z
                        );
                        
                        // 添加到场景
                        scene.add(object);
                        backgroundModels.push(object);
                        
                        console.log('✅ 背景模型加载完成:', modelInfo.name);
                        resolve();
                    },
                    undefined,
                    (error) => {
                        console.error('加载背景模型失败:', error);
                        reject(error);
                    }
                );
            });
        }
        
        // 更新UI
        updateCurrentBackgroundModelsList();
        updateBackgroundModelControlSelect();
        await renderBackgroundModelsGrid(); // 刷新模型列表，更新加载状态
        
        console.log('✅ 组合加载完成');
    } catch (error) {
        console.error('加载组合失败:', error);
        showNotification('加载组合失败: ' + error.message, 'error');
    }
}

if (typeof window !== 'undefined') {
    window.refreshBackgroundModelsList = refreshBackgroundModelsList;
    window.loadCompositionFromURL = loadCompositionFromURL; // 暴露给全局
}
