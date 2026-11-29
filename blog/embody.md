---
title: embody
tags:
  - 具身智能
  - HMR
  - 3D视觉
---

# embody

本页用于长期记录具身智能（Embodied AI）与 3D/4D 人体-场景重建研究笔记。首期先系统整理看论文、做实验、对表格时最核心的评测指标体系——以**人体网格恢复（HMR / 4D Humans）与人-场物理交互（HSI / HOI）**为主，同时覆盖**3D 场景与局部物体几何、渲染、相机位姿及具身下游任务**标准。

---

## 一、先搞懂“对齐方式”：为什么同是 MPJPE 含义差这么多？

读 HMR 论文最容易混淆的往往不是误差公式本身，而是**算误差之前对预测骨架做了什么对齐（Alignment）**。误差本质上都是预测点与真值点之间的欧氏距离，不同指标的核心差别在于：**评测脚本允许先帮你“消除”掉哪些自由度**（平移 `t`、旋转 `R`、尺度 `s`）。

| 对齐方式 | 消除的自由度 | 保留考察的能力 | 常见前缀 / 指标 | 一句话理解 |
| --- | --- | --- | --- | --- |
| 无对齐（绝对坐标） | 无（`t, R, s` 全保留） | 绝对深度、空间定位、朝向、体型、姿态 | `MRPE`、`Abs-MPJPE` | 人在相机或世界坐标系里**到底站得准不准** |
| **根对齐（Root-Aligned）** | **仅消除平移 `t`**（预测与真值骨盆重合） | **全局朝向 `R` + 尺度/体型 `s` + 局部关节姿态** | 默认 `MPJPE`、`PVE`、`V2V` | 把人搬到同一个原点，看他**朝向、高矮胖瘦、动作**对不对 |
| 普氏对齐（Procrustes, PA） | 消除 `t + R + s`（最优 `Sim(3)` 贴合） | **纯粹的局部相对姿态与比例** | `PA-MPJPE`、`PA-PVE` | 允许把人平移、转正、缩放贴合后，**只看动作本身像不像** |
| 序列首帧对齐（World） | 仅用片段前几帧（常见前 2 帧）对齐 `R, t` | 整段视频的**全局轨迹漂移 + 朝向 + 姿态** | `W-MPJPE`、`W-MPJPE₁₀₀` | 起点对齐后放手，看走完整段路**歪了多远** |
| 序列全局对齐（World-Aligned） | 整段序列共享同一组全局 `Sim(3)` / `SE(3)` | 消除起始坐标歧义后的**整体轨迹形状与一致性** | `WA-MPJPE`、`WA-MPJPE₁₀₀` | 把整段轨迹当作一个刚体整体贴合，看**相对运动轨迹**准不准 |

> **实战案例：为什么“足底高度误差下降，但根对齐 MPJPE 反而上升”？**
>
> 假设在 PROX 上启用地面足底约束后，足底高度误差从 `89.54 mm` 降到 `63.64 mm`，但根对齐 `MPJPE` 却从 `89.03 mm` 升到 `95.91 mm`。原因非常直接：如果把拟合出的地面平面无差别套用到所有人（包括其实**悬空、坐着、翘脚**的人，或地面法向本身有倾斜），运动学链优化为了把脚强行拉向地面，会**掰弯腿部关节角或扭转人体整体朝向 `R`**。
>
> 由于**根对齐只消除骨盆平移 `t`，不消除旋转 `R` 和关节形变**，被拉歪的朝向与腿部姿态会全部计入根对齐 `MPJPE`。排查时只要把三个指标并排对照，立刻能定位病根：
>
> - `PA-MPJPE` 几乎不变，但 `MPJPE` 明显上升 → **全局朝向 `R` 或体型尺度 `s` 被拉歪了**；
> - `PA-MPJPE` 同步上升 → **局部关节姿态本身被约束破坏了**；
> - `MPJPE` 很稳，但 `MRPE` 爆炸 → **纯相机深度/平移 `t`（或相机内参 `K`）估偏了**。

---

## 二、人体重建（HMR / 4D Humans）核心指标

### 2.1 单帧 3D 人体姿态、体型与绝对定位

| 指标 | 英文全称 | 方向 / 单位 | 对齐与计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `MPJPE` | Mean Per-Joint Position Error | `↓ mm` | **默认即根对齐**：先把预测与真值骨盆平移重合，再求所有关节点 3D 欧氏距离均值：`(1/J) Σ ‖(p̂ⱼ − p̂_root) − (pⱼ − p_root)‖₂` | 单帧 HMR 最核心综合指标，同时考察局部姿态、全局朝向与尺度；论文未写前缀时通常即指**根对齐 MPJPE** |
| `PA-MPJPE` | Procrustes-Aligned MPJPE | `↓ mm` | 每帧先求最优 `Sim(3)`（平移 `t` + 旋转 `R` + 缩放 `s`）将预测骨架贴合到真值，再算关节点平均欧氏距离 | 又称 Reconstruction Error；纯看局部姿态精度，数学上必然满足 `PA-MPJPE ≤ MPJPE` |
| `PVE` / `MVE` | Per-Vertex Error / Mean Vertex Error | `↓ mm` | 默认根对齐后，计算 SMPL / SMPL-X 网格全部顶点（如 6890 或 10475 个）的平均 3D 距离（也叫 `V2V`） | 比 `MPJPE` 更敏感地捕捉**体型胖瘦（`β` 参数）、肢体扭转、手脚末端与表面朝向** |
| `PA-PVE` | Procrustes-Aligned PVE | `↓ mm` | 对顶点做普氏对齐后再算平均顶点误差 | 剥离全局朝向和缩放后的纯局部表面形变与体型误差 |
| `MRPE` | Mean Root Position Error | `↓ mm` | **无对齐**，直接在相机坐标系下算预测根节点与真值根节点的 3D 距离：`‖t̂_root − t_root‖₂`（常拆分 `x / y / z`） | 衡量人在相机空间中的**绝对 3D 位置**（如 Multi-HMR、Human3R）；深度方向 `z` 通常占最大误差比例，极度依赖焦距/内参 `K` 与场景尺度先验 |
| `Abs-MPJPE` | Absolute / Camera-Space MPJPE | `↓ mm` | 不做根对齐，直接在相机坐标系下求全部关节点的 3D 欧氏误差均值 | 混合考核绝对定位与局部姿态，数值上通常由 `MRPE` 主导 |
| `3D-PCK` / `AUC` | Percentage of Correct Keypoints / Area Under Curve | `↑ %` | 3D 误差小于阈值（常见 `150 mm`）的关节点占比；`AUC` 为多阈值（如 `0–150 mm`）曲线下面积 | 对极端离群遮挡帧不敏感，常用于 3DPW、MPI-INF-3DHP 等野外基准 |
| `MPJRE` | Mean Per-Joint Rotation Error | `↓ °` | 预测与真值各关节旋转矩阵之间的测地线角度差均值 | 直接评估 SMPL 旋转参数（`θ`）与朝向准确度，不受骨骼长度尺度影响 |
| `2D Reproj.` / `OKS` | 2D Reprojection Error / Object Keypoint Similarity | `↓ px` / `↑ %` | 3D 关节点投影回图像平面后的像素误差，或 COCO 标准的尺度归一化关键点相似度 | 只反映“画面上贴不贴合”；2D 对得极准仍可能因透视歧义导致 3D 深度严重偏离 |

### 2.2 视频序列、世界坐标与多人评测（4D HMR / Multi-Person）

| 指标 | 英文全称 | 方向 / 单位 | 计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `W-MPJPE` | World MPJPE（常见 `W-MPJPE₁₀₀`） | `↓ mm` | 将长视频按固定窗口（如 100 帧）分段，仅用每段**前 2 帧**对齐世界坐标系，计算段内所有帧关节点误差 | 严苛评估世界坐标系下的**全局轨迹漂移与朝向稳定性**（EMDB、SLOPER4D、RICH 标配） |
| `WA-MPJPE` | World-Aligned MPJPE（常见 `WA-MPJPE₁₀₀`） | `↓ mm` | 对整个窗口（如 100 帧）统一做**一次全局普氏对齐**，再算段内所有帧关节点误差 | 消除首帧朝向歧义，专注衡量整段运动轨迹的相对几何精度与一致性 |
| `RTE` | Root Translation Error | `↓ %` | 整段序列做刚体对齐后，根节点位置误差除以真实运动总路程的百分比 | 衡量长距离行走/运动时的**位移漂移率**，按路程归一化后便于跨长度视频对比 |
| `Jitter` | 3D Joint Jitter（加加速度） | `↓ 10 m/s³` | 关节点 3D 坐标对时间的**三阶导数**（Jerk）幅值均值 | 无参考平滑度指标；越高说明骨架抖动越厉害（注意：过度平滑也会把真实急停抹平，需结合 GT 看） |
| `Accel Error` | Acceleration Error | `↓ m/s²` | 预测与真值关节点**二阶加速度向量**之差的均值（也常见 `mm/frame²`） | 衡量时序动作流畅度与动力学一致性，比纯 `Jitter` 更能区分“真实加速”与“高频抖动” |
| `F1` / `Recall` / `AP` | Multi-Person Detection & Matching | `↑ %` | 多人场景先按 2D IoU / OKS 或 3D 根距离做 Hungarian 匹配，再统计检出精确率与召回率 | **极易踩坑**：不同模型对拥挤图的人数截断上限不同（例如输出 15 人 vs 截到 10 人）；比较 `MPJPE` 时必须区分**全体匹配结果**与**同一检测身份交集** |
| `IDSW` / `HOTA` | ID Switches / Higher Order Tracking Accuracy | `↓` / `↑ %` | 统计视频跨帧人物身份切换次数，以及检测与关联综合跟踪得分 | 评估 4D 多人重建在交叉遮挡时是否跟丢或串号 |

### 2.3 人-场交互与物理合理性（HSI / HOI）

| 指标 | 英文全称 | 方向 / 单位 | 计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `FS` / `Foot Skating` | Foot Skating / Foot Sliding | `↓ mm` 或 `%` | 当足部处于低高度/静止接触状态时，相邻帧足底水平滑动距离均值（或超过速度阈值的滑步帧占比） | 衡量“踩冰滑步”伪影，是世界坐标系人体运动最直观的物理指标 |
| `Foot Height Error` | Ground / Foot Height Error | `↓ mm` | 足底关键点（脚踝/脚跟/脚尖最低点）到真实或拟合地面平面的绝对高度差 | 量化浮空（Floating）或陷地（Sinking）；**务必与根对齐 `MPJPE` 联合看**，切忌“把悬空脚硬拽贴地” |
| `Penetration` / `Non-Collision` | Scene/Object Penetration & Non-Collision Score | `↓ %` / `↓ mm` / `↑ %` | 进入场景/物体内部（`SDF < 0`）的人体顶点占比或平均穿透深度；`Non-Collision` 为未穿模顶点比例 | 防止人体穿墙、穿椅子、手穿物体（PROX / PLACE / PhySIC 高频指标） |
| `Contact Score` / `Contact F1` | Human-Scene Contact Accuracy | `↑ %` | 预测接触点（足底、臀部、手部）与真值接触标注的 `F1 / IoU`，或落在场景表面阈值内的接触率 | 与穿模率是**跷跷板关系**：只压穿模很容易让人整体浮空，必须把 Contact 和 Non-Collision 一起报 |
| `Floating Distance` | Support Hovering / Floating Error | `↓ mm` | 站、坐、躺等支撑态下，人体最低接触顶点到支撑表面的正向悬空距离 | 专门捕捉人体“飘在地面或椅面上方”的问题 |
| `HOI Relative Error` | Human-Object Relative Error（如 `O-MPJPE`） | `↓ mm` | 先对齐人体根节点再算物体顶点误差（或先对齐物体再算手部/人体误差） | 衡量人与交互物体的相对抓握、支撑、接触空间关系（BEHAVE、InterCap、GRAB 常用） |
| `w/ GT K` vs `w/o GT K` | With / Without Ground-Truth Camera Intrinsics | 评测前提 | 推理时是否输入真实相机内参矩阵 `K`（焦距 `f`、主点 `c`） | 野外图片和非常规宽高比下往往无真值内参；如 Human3R 重点对比无 GT `K` 与跨分辨率（Out-of-distribution）下的退化幅度 |

---

## 三、3D 场景、局部物体与渲染指标

### 3.1 3D 表面与几何重建（点云 / Mesh / TSDF）

| 指标 | 英文全称 | 方向 / 单位 | 计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `CD` | Chamfer Distance（倒角距离） | `↓ m / cm / mm` | 双向最近邻距离之和（或均值）：预测点到真值表面最近距离（`Acc`） + 真值点到预测表面最近距离（`Comp`） | 3D 网格/点云重建最通用几何指标；**注意不同论文有的用 `L₂²`、有的用 `L₂`、有的乘 1000**，跨论文对比前必须核对脚本实现 |
| `Acc` | Accuracy（准确度） | `↓ m / cm` | 从预测表面采样点到真值表面的平均最近邻距离 | 衡量“建出来的东西准不准、有没有漂浮噪点和假面” |
| `Comp` | Completeness（完整度） | `↓ m / cm` | 从真值表面采样点到预测表面的平均最近邻距离 | 衡量“有没有漏建或背面大空洞”——例如单视角深度构面常出现 `Acc` 尚可但背面 `Comp` 极差 |
| `F-Score` (`@τ`) | Surface F1-Score（如 `F1@5cm` / `1cm`） | `↑ %` | 距离小于阈值 `τ` 的 `Precision`（准确点占比）与 `Recall`（覆盖点占比）的调和平均 | 抗极端飞点（Outliers）干扰，比 `CD` 更贴近视觉与 TSDF 表面重建质量（2DGS、ScanNet 标配） |
| `NC` | Normal Consistency（法线一致性） | `↑ (0–1)` | 最近邻对应点之间表面法向量余弦相似度的绝对值均值 | 专门衡量表面是否光滑、朝向是否正确，能区分“点位很近但网格坑洼起皱” |
| `3D IoU` / `Voxel IoU` | 3D Bounding Box / Occupancy IoU | `↑ %` | 预测与真值 3D 包围盒或体素占据空间的交并比 | 常用于 3D 物体检测、室内布局恢复与体素占据预测 |

### 3.2 深度估计与点图预测（Metric Depth / Feed-Forward 3D）

| 指标 | 英文全称 | 方向 / 单位 | 计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `AbsRel` | Absolute Relative Error | `↓`（常乘 100%） | `(1/N) Σ abs(d̂ᵢ − dᵢ) / dᵢ` | 深度估计头号指标；按真值深度归一化，近处错 `0.1 m` 比远处错 `0.1 m` 惩罚更重 |
| `SqRel` | Squared Relative Error | `↓` | `(1/N) Σ (d̂ᵢ − dᵢ)² / dᵢ` | 对离群大误差（如物体边界飞点）惩罚更严厉 |
| `RMSE` / `RMSE log` | Root Mean Squared Error | `↓ m` | 深度均方根误差 / 对数深度均方根误差 | 直观反映绝对米制深度误差量级，`Metric Depth` 必看 |
| `δ₁` / `δ₂` / `δ₃` | Threshold Accuracy (`δ < 1.25ᵏ`) | `↑ %` | 满足 `max(d̂ᵢ/dᵢ, dᵢ/d̂ᵢ) < 1.25ᵏ` 的有效像素比例 | 直观反映深度估计“基本可用”的像素占比，其中 `δ₁`（`< 1.25`）最核心 |
| `Metric` vs `Median-Scaled` | 尺度对齐前提 | 评测前提 | `Metric` 直接评估米制深度；`Median-Scaled` / `Affine-Invariant` 会先用中位数或线性变换对齐真值尺度 | 对比 CUT3R、Human3R、DUSt3R 等方法时务必看清尺度前提；仅相对深度准不能直接定位绝对 3D 人体 |

### 3.3 新视角渲染质量（3DGS / 2DGS / NeRF）

| 指标 | 英文全称 | 方向 / 单位 | 计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `PSNR` | Peak Signal-to-Noise Ratio | `↑ dB` | 基于像素级均方误差 `MSE` 的对数信噪比 | 越高说明像素颜色越接近真值，但对轻微模糊不敏感（有时 PSNR 高但细节发糊） |
| `SSIM` | Structural Similarity Index | `↑ (0–1)` | 从亮度、对比度、结构三个维度对比局部图像块 | 比 PSNR 更贴近人眼对边缘和结构纹理的感知 |
| `LPIPS` | Learned Perceptual Image Patch Similarity | `↓` | 用预训练网络（VGG / AlexNet）深层特征计算感知距离 | 最符合人眼主观清晰度与真实感判断；**注意：渲染三指标高不代表 3D 几何（`CD / F-Score`）一定好** |

---

## 四、相机位姿估计与 SLAM 指标

在 4D 人体-场景联合重建（如 Human3R、CUT3R、MegaSaM、TRAM、VGGT）中，相机轨迹不准会直接拖垮世界坐标系下的 `W-MPJPE` 和 `RTE`。

| 指标 | 英文全称 | 方向 / 单位 | 计算逻辑 | 核心考察点 & 备注 |
| --- | --- | --- | --- | --- |
| `ATE` | Absolute Trajectory Error | `↓ m` | 整条估计轨迹与真值做 `Sim(3)`（单目无尺度）或 `SE(3)`（米制尺度）对齐后，各帧相机中心的 `RMSE` | 衡量全局轨迹精度，对长序列累积漂移极其敏感 |
| `RPE trans` | Relative Pose Error (Translation) | `↓ m`（或 `m/s`） | 相邻帧（或固定间隔 `Δt`）之间**相对位移**的误差均值 / RMSE | 衡量局部帧间里程计精度，不受早期累积漂移影响 |
| `RPE rot` | Relative Pose Error (Rotation) | `↓ °` | 相邻帧之间**相对旋转**的测地线角度误差 | 衡量相机旋转跟踪是否稳健 |
| `AUC@5°/10°/30°` | Relative Pose AUC | `↑ %` | 取帧间相对旋转误差与平移方向误差的最大值，统计在 `5° / 10° / 30°` 阈值内的曲线下面积 | 无尺度两视图/多视图相机恢复（如 DUSt3R、VGGT）常用指标 |

---

## 五、具身智能（Embodied AI）下游任务常用指标

从 3D 感知与人体-场景重建走向具身决策、导航与控制时，常见评测指标集中在以下几类：

| 方向 | 指标 | 英文全称 | 方向 / 单位 | 核心含义 |
| --- | --- | --- | --- | --- |
| 具身导航（VLN / ObjectNav） | `SR` | Success Rate | `↑ %` | 回合结束时智能体停在目标容差半径内且正确触发停止的比例 |
| 具身导航 | `SPL` | Success weighted by Path Length | `↑ %` | `SR × (最短路径 / 实际路径)`；同时考察成功率与路径效率，绕远路会被大幅扣分 |
| 具身导航 | `NE` / `DTG` | Navigation Error / Distance to Goal | `↓ m` | 回合结束时智能体到目标点的剩余测地线距离 |
| 具身操作（Manipulation / VLA） | `SR` / `Avg. Len` | Task Success Rate / Average Completed Tasks | `↑ %` / `↑` | 单任务成功率，以及长程连续子任务链平均完成步数（如 CALVIN、LIBERO、RLBench） |
| 灵巧抓取 / HOI | `Grasp SR` / `Q1` / `Pen.` | Grasp Success & Physical Stability | `↑ %` / `↓ mm` | 仿真器施加重力与扰动抬起物体不掉落的比例，并结合手-物穿模深度综合评估 |
| 人形 / 全身控制（WBC） | `Succ` / `MPJPE_g` / `Vel Err` | Motion Tracking Success & Tracking Error | `↑ %` / `↓ mm` | 仿真或真机跟踪参考人体动作不跌倒的成功率，以及全局/局部关节位置与速度跟踪误差 |

---

## 六、高频基准数据集与实验排错清单

### 6.1 常用评测数据集速查

| 数据集 | 场景特点 | 核心真值 | 最常关注指标 |
| --- | --- | --- | --- |
| `3DPW` | 野外动态手持相机、单/多人 | IMU 融合 SMPL | `PA-MPJPE`、`MPJPE`、`PVE`、`Accel Error` |
| `EMDB` | 野外长视频、复杂动态相机运动 | 世界坐标 SMPL + 相机轨迹 | `W-MPJPE`、`WA-MPJPE`、`RTE`、`Jitter`、`FS` |
| `PROX` | 室内单目 RGB-D、强人-场交互（坐/躺/靠） | 静态 3D 场景扫描 + 伪真值 SMPL-X | `MPJPE`、`PVE`、足底高度、穿模率、接触率 |
| `RICH` | 室内外多视角、高精度激光扫描场景 | 高精度 3D 场景 + SMPL-X + 接触标注 | `MPJPE`、`PA-MPJPE`、`W-MPJPE`、`Contact`、`Penetration` |
| `SLOPER4D` | 户外大范围 LiDAR 采集 | 世界坐标场景点云 + 人体 + 相机 | `W-MPJPE`、`WA-MPJPE`、`ATE`、`RTE` |
| `BEDLAM` / `AGORA` | 高质量合成多人与重遮挡场景 | 精确 SMPL-X + 真实相机内参 | `PVE`、`MPJPE`、`PA-MPJPE`、`MRPE`、`F1` |
| `BEHAVE` / `InterCap` | 室内全身人-物交互（搬/坐/拿大物体） | 人体 SMPL + 物体 6DoF 位姿与网格 | `CD`（人/物）、`HOI Relative Error`、`Penetration` |
| `ScanNet` / `7-Scenes` | 室内静态 RGB-D 扫描 | 真实深度、场景 Mesh、相机位姿 | `AbsRel`、`δ₁`、`CD`、`F-Score`、`ATE` |

### 6.2 看实验表格时的 4 条避坑原则

1. **先核对对齐前提**：有没有喂 `GT K`？`MPJPE` 是根对齐、普氏对齐还是绝对坐标？深度是 `Metric` 还是做了 `Median-Scaled`？不同前提的数字不能直接横向比。
2. **多人场景必核检出样本集**：拥挤画面下不同方法检出人数上限不同（如 15 人 vs 10 人），只报匹配子集的 `MPJPE` 可能会掩盖漏检，必须把 `F1 / Recall` 和“同检出身份交集”分开列清楚。
3. **物理指标与姿态指标必须联看**：足底高度、穿模率、接触率改善时，必须同步检查根对齐 `MPJPE` 与 `PA-MPJPE`；把“找到了地面”和“这只脚确实该贴地”混为一谈，往往会用牺牲姿态换来好看的足底误差。
4. **外观指标不能替代几何检验**：对于 3DGS / 2DGS 及多视角渲染提取的 TSDF 表面，高 `PSNR / SSIM` 只代表训练视角长得像，是否真正改善三维几何，必须用独立 3D 扫描下的 `CD`、`Acc / Comp`、`F-Score` 与 `NC` 检验。
