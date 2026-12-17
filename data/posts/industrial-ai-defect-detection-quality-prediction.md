工业缺陷检测的难点不是模型不够大，而是缺陷样本太少、缺陷形态会变、标注成本高。因此工程上把问题分成两类：有足够缺陷样本时做监督分割；几乎没有缺陷样本时做"只学习正常样本"的异常检测。本篇覆盖两条路径，并把结果接到质量预测。

## 监督分割：样本足够时

```text
输入图像 X -> 编码器 -> 解码器 -> 像素级缺陷概率 P(defect | x_i)
损失:  L = - sum_i [ y_i log p_i + (1 - y_i) log (1 - p_i) ] / N
```

[Tabernik 2020](#/papers?kind=paper&target=pub-tabernik-segmentation-defect-2020) 的方法通过分割网络减少了对大量标注的依赖；但即便如此，工业数据仍需要在**每类缺陷**上收集足够样本，否则召回率无法保证。

## 无监督异常检测：只学习正常样本

```text
特征提取:  z_i = phi(x_i)            （预训练网络中间层特征）
记忆库:    M = { z : z 来自正常样本 }
异常得分:  s(x) = min_{m in M} || phi(x) - m ||^2
阈值:      s(x) > tau  -> 判为异常
```

这就是 PatchCore 的核心：用局部感知的 patch 特征建立记忆库，再用核心集采样压缩记忆库规模。[Roth 2022](#/papers?kind=paper&target=pub-roth-patchcore-2022) 在 MVTec AD 上验证了这种简单方法的精度。更早的[Schölkopf 2001](#/papers?kind=paper&target=pub-scholkopf-ocsvm-2001) 用单类 SVM 估计高维分布的支撑集，是同一思想的核方法版本。

## 用 Python 实现一个最小异常检测器

```python
import numpy as np

def patch_scores(train_features, test_features, k=1):
    """train_features: (N, D) 正常样本特征；test_features: (M, D) 待测样本特征。"""
    scores = []
    for z in test_features:
        d = np.linalg.norm(train_features - z, axis=1)
        scores.append(np.sort(d)[:k].mean())     # 最近 k 个邻居的平均距离
    return np.array(scores)

rng = np.random.default_rng(0)
normal = rng.normal(size=(500, 8))
test = np.vstack([rng.normal(size=(50, 8)), rng.normal(loc=4.0, size=(5, 8))])
s = patch_scores(normal, test)
tau = np.quantile(patch_scores(normal, normal[:100]), 0.99)
print('flagged:', int((s > tau).sum()), 'of', len(s))   # 预期约 5 个异常被标出
```

这个示例省略了特征提取与图像 patch 处理，但保留了"距离 + 阈值"的结构。阈值 `tau` 的选择要在验证集上做，而不能用训练集的最小距离。

## 质量预测与统计过程控制

缺陷检测回答"这一件好不好"，质量预测回答"下一批会不会出问题"。多变量统计过程控制用主成分或偏最小二乘把高维过程变量投影到低维空间，再监控 Hotelling 统计量与平方预测误差：

```text
T^2 = x^T P Sigma^-1 P^T x        SPE = || x - P P^T x ||^2
控制限由历史正常数据估计；超出控制限即报警。
```

[MacGregor 1995](#/papers?kind=paper&target=pub-macgregor-spc-multivariate-1995) 是这一方向的经典综述。站内 [SPC 分析实验室](#/lab/spc-analysis)给出了单变量控制图的交互演示。

## 工程限制与故障模式

- **域偏移**：换批次、换光源、换相机后模型失效，需要持续监控输入分布。
- **阈值漂移**：异常得分分布随产品变化，固定阈值会误报或漏报。
- **标注偏差**：人工标注不一致会让"监督"模型学习标注者的习惯而不是缺陷本身。
- **可解释性**：产线需要知道"为什么判 NG"，热力图或缺陷区域是必要输出。

## 方法对比

| 方法 | 需要缺陷样本 | 优点 | 风险 |
| --- | --- | --- | --- |
| 监督分割 | 多 | 精度高、可定位 | 样本收集成本高 |
| 单类 SVM 或自编码器 | 否 | 部署简单 | 对复杂纹理误报高 |
| 记忆库异常检测（PatchCore 类） | 否 | 无需训练、可解释 | 记忆库与推理开销随样本增长 |
| 多变量 SPC | 否 | 过程变量可直接使用 | 对非线性过程建模不足 |

## 与 R1–R5 的关联

- [[post:object-detection-yolo-to-grounding-dino|目标检测从 YOLO 到 Grounding DINO]]覆盖通用检测器；工业缺陷需要针对小样本与高分辨率做适配。
- [[post:segment-anything-sam-to-sam3|SAM 系列]]可用于半自动标注，降低缺陷标注成本。
- [[post:robot-perception-manipulation-panorama|感知与操作全景]]把视觉放在机器人系统的上游。

## 小结

工业缺陷检测应优先问"有没有缺陷样本"，再决定用监督分割还是无监督异常检测；质量预测把检测前移到过程变量，用统计控制图降低事后报废。

## R7 延伸：质量预测与闭环质量控制

- [[post:soft-sensor-quality-prediction-closed-loop-control|软测量、质量预测与闭环质量控制]]：从离线质量预测走向带延迟对齐、置信度与回退的闭环应用。
- [[post:industrial-process-drift-detection-online-compensation|工业过程漂移检测与在线补偿]]：区分短时扰动与持续漂移，并限制补偿权限。
- [[post:iterative-learning-run-to-run-control|迭代学习控制与 Run-to-Run Control]]：把批次质量结果转化为保守、可审计的配方调整。
