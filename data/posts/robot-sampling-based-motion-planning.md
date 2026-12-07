位形空间的维度上去之后，网格化搜索不可行。采样式方法放弃"穷举所有位形"，改为随机采样并连接，把路径规划化归为图搜索或树搜索。它们在高维空间里几乎总能给出解，但"几乎总"和"最优"是两件事，需要不同的算法保证。

## 四个性质

评价采样式算法先看这四条：

| 性质 | 含义 | 代价 |
| --- | --- | --- |
| 概率完备 | 有解时，采样数趋于无穷则以概率一找到解 | 不保证有限时间内成功 |
| 渐近最优 | 代价随采样数增加收敛到最优 | 需要重连或批量处理 |
| 完备性 | 有限时间内确定给出解或判定无解 | 需要解析结构，通常不可得 |
| 单次查询效率 | 一次查询的耗时 | 取决于预处理与碰撞检测 |

实用系统里概率完备已经足够，关键是把有限时间内的成功率与路径质量做上去。

## PRM：预处理建图

[概率路图](#/papers?kind=paper&target=pub-kavraki-prm-1996)（PRM）分两阶段。预处理阶段在自由空间采样并连接邻近点建图；查询阶段把起终点接入图并做图搜索。

```text
预处理（只做一次，可复用）
  重复 N 次：采样 q_rand；拒绝落在障碍内或超限位的点
  对每个新点 q：找 k 个近邻，逐条做边碰撞检测，通过则连边
查询
  把 q_start 与 q_goal 分别接入图（同样做边检测）
  用 Dijkstra 或 A* 搜索
```

PRM 适合"环境不变、查询很多"的场合，例如固定工位的多种抓取点。预处理成本可以摊销。缺点是环境变化后需要重建图，动态障碍下不适用。

### 边碰撞检测是主要开销

每条边都要沿线段做碰撞检测。常见做法是按步长离散采样，步长越小越安全但越慢。更严格的做法是连续碰撞检测，见[[post:robot-collision-detection-realtime-planning|碰撞检测与实时规划]]。

```python
import math

def edge_free(qa, qb, is_free, step=0.02):
    """按最大关节步长离散采样检查整条边。"""
    delta = [qb[i] - qa[i] for i in range(len(qa))]
    n = max(1, int(math.ceil(max(abs(d) for d in delta) / step)))
    for k in range(n + 1):
        s = k / n
        q = tuple(qa[i] + s * delta[i] for i in range(len(qa)))
        if not is_free(q):
            return False
    return True
```

步长必须与机器人尺寸匹配：机器人最快扫过的距离要小于最薄障碍的厚度，否则会漏检。

## RRT：单次查询的树搜索

[随机运动学规划](#/papers?kind=paper&target=pub-lavalle-kuffner-rrt-1999)把 RRT 扩展到含动力学约束的情形，状态空间同时包含位形与速度。对纯几何问题，RRT 从起点长一棵树：

```text
q_new = steer(q_nearest, q_rand, step)
if 边无碰撞: 加入树
```

[RRT-Connect](#/papers?kind=paper&target=pub-kuffner-rrt-connect-2000)改进了两点：从起点与终点同时长树，并让每棵树朝对方贪心延伸直到障碍。双向生长显著减少搜索时间，是工业实现里的默认选择。

RRT 的问题：它只保证概率完备，路径质量随采样数增加不收敛到最优。原因在于新点只连最近邻，而最近邻会随新点加入而变化，已有的边不会被修正。

## RRT*：渐近最优的重连

[采样式最优规划](#/papers?kind=paper&target=pub-gammell-bit-star-2015)给出了 PRM*、RRT* 等算法的渐近最优性证明，核心改动是两点：

```text
1. 邻域半径随采样数缩小：r(n) = γ (log n / n)^(1/d)
   而不是固定 k 近邻
2. 重连：新点先在邻域内选代价最小的父节点，
   再检查能否通过新点降低邻域内其他节点的代价
```

重连让整棵树随采样数增加不断改善。代价是每插入一个点都要遍历邻域，计算量比 RRT 高一个量级。

### 渐近最优的收敛速度

渐近最优只保证收敛，不保证收敛速度。实际经验：

```text
RRT      很快给出可行解，路径明显次优
RRT*     前期与 RRT 接近，后期逐渐改善，收敛很慢
```

高维空间里 RRT* 在有限时间内往往改善有限。工程上更常见的是"RRT 给解 + 后处理平滑"，而不是指望 RRT* 收敛。

## Informed RRT*：把采样集中到有希望的区域

[Informed RRT*](#/papers?kind=paper&target=pub-gammell-informed-rrt-star-2014)用当前最优代价 c_best 构造一个椭球启发：任何比当前解更优的路径都必须完全落在该椭球内。采样只在椭球内进行。

```text
起点与终点为椭球焦点的超椭球，长轴 = c_best
c_best 越小，椭球越小，采样越集中
```

这个改动不改算法结构，只改采样分布，因此在同等采样数下收敛更快。初始时 c_best = ∞，退化为普通 RRT*，无需特殊处理。

## BIT*：批量采样加启发式图搜索

[BIT*](#/papers?kind=paper&target=pub-gammell-bit-star-2015)把采样与搜索解耦：按批采样，把批内所有点与边组织成隐式随机几何图，用带启发的图搜索处理，并只保留可能改善当前解的边。

```text
每批：采样一批点 → 加入隐式图
      按 f 值优先队列扩展边
      边碰撞检测后加入或丢弃
      更新当前最优解 → 剪掉代价超过 c_best 的边
```

BIT* 兼具渐近最优与更好的实际收敛表现，代价是实现复杂、需要维护优先队列与边的状态。

## FMT*：一次外扩式搜索

[快速行进树](#/papers?kind=paper&target=pub-janson-fmt-star-2015)（FMT*）在固定采样点集合上做一次类似 Dijkstra 的外扩搜索，不做重复重连，因此每次查询只需一遍扫描。它在高维空间里比 RRT* 快，但需要预先采样足够的点。

## 对照表

| 算法 | 渐近最优 | 预处理 | 单次查询 | 实现复杂度 |
| --- | --- | --- | --- | --- |
| PRM | 否（PRM* 是） | 重 | 快 | 低 |
| RRT | 否 | 无 | 中 | 低 |
| RRT-Connect | 否 | 无 | 快 | 低 |
| RRT* | 是 | 无 | 慢 | 中 |
| Informed RRT* | 是 | 无 | 中 | 中 |
| BIT* | 是 | 无 | 中 | 高 |
| FMT* | 是 | 采样 | 快 | 中 |

[采样式规划综述](https://doi.org/10.1109/ACCESS.2014.2302442)对这些方法的分类、性质与评估口径有更完整的整理。

## 捷径平滑：最实用的后处理

采样路径是锯齿状的，捷径平滑几乎总是能显著改善质量：

```python
import random

def shortcut(path, is_free, rng, iters=300):
    """随机尝试用直线替换中间段，保留起止点。"""
    best = list(path)
    for _ in range(iters):
        if len(best) <= 2:
            break
        i = rng.randrange(0, len(best) - 2)
        j = rng.randrange(i + 2, len(best))
        if edge_free(best[i], best[j], is_free):
            best = best[:i + 1] + best[j:]
    return best
```

300 次尝试通常能把路点数量从几十个降到个位数。平滑后再做轨迹生成，比在规划阶段追求最优更划算。

## 适用条件与工程限制

- 概率完备不等于"总能成功"。狭窄通道里采样命中率极低，需要专门的窄通道策略或增加采样数。
- 采样点的碰撞检测是主要开销，GPU 批量检测可以显著加速，见[[post:robot-collision-detection-realtime-planning|碰撞检测与实时规划]]。
- 渐近最优的收敛速度在高维空间里通常不实用。
- 几何规划不处理速度与加速度上限。这要交给[[post:robot-trajectory-time-parameterization|轨迹时间参数化]]。
- 采样路径由直线段组成，关节速度在路点处不连续，必须做轨迹平滑后才能执行。
- 随机性使结果不可复现。工程上必须固定随机种子，并在日志里记录，否则无法排查偶发失败。

## 经典方法与现代方法的对比

| 维度 | 经典采样式 | 现代做法 |
| --- | --- | --- |
| 碰撞检测 | 逐点串行 | GPU 批量、距离场预计算 |
| 启发 | 欧氏距离 | 可采纳椭球、学习到的代价 |
| 后处理 | 捷径平滑 | 轨迹优化、基于梯度的平滑 |
| 不确定性 | 假设环境已知 | 置信度感知的规划 |

现代做法没有取代采样式，而是加速它的瓶颈环节。本系列的[[post:robot-optimization-based-motion-planning|优化式运动规划]]讨论如何用优化进一步改善路径质量。

## 与站内内容的关联

本文是[[post:robot-motion-planning-control-panorama|机器人运动规划与控制技术全景]]的第五篇。位形空间与碰撞检测见[[post:robot-collision-detection-realtime-planning|碰撞检测与实时规划]]，采样路径的时间化见[[post:robot-trajectory-time-parameterization|轨迹时间参数化]]，平滑与优化见[[post:robot-optimization-based-motion-planning|优化式运动规划]]。移动机器人的网格搜索可对照[路径规划实验室](#/lab/path-planning)的 A* 与 Dijkstra 实现。本系列的[[post:robot-motion-planning-control-case|端到端规划控制案例]]给出 RRT-Connect 加捷径平滑的完整可运行实现。课程侧配合[自主移动机器人](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E8%87%AA%E4%B8%BB%E7%A7%BB%E5%8A%A8%E6%9C%BA%E5%99%A8%E4%BA%BA)与[算法与数据结构](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E7%AE%97%E6%B3%95%E4%B8%8E%E6%95%B0%E6%8D%AE%E7%BB%93%E6%9E%84)。
