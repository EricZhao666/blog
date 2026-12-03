# 机器人遥操作、示教数据采集与数据处理

[[post:robot-training-data-oxe-droid-lerobot|R1 数据体系]]描述公开数据怎样组织。本篇从一次示教的原始日志出发，重点解决时间、坐标、回合边界和训练样本的可追溯性。

## 选择遥操作接口

| 方案 | 优势 | 需要校准的误差 |
| --- | --- | --- |
| 同构主从臂 | 关节动作语义直接，适合精细双臂 | 零位、对应关节方向、机械主从延迟 |
| 6D 鼠标或 VR 控制器 | 可跨机构，易采笛卡尔轨迹和接管 | 坐标轴、缩放、姿态连续性、网络延迟 |
| UMI 手持夹具 | 可在多地采集，不要求同步占用机器人 | 手持设备位姿估计、夹爪遮挡、机器人可达性及部署延迟 |

[Mobile ALOHA](#/papers?kind=paper&target=pub-mobile-aloha-2024)将全身遥操作扩展到移动操作。[UMI](#/papers?kind=paper&target=pub-umi-2024)用相对动作表示和延迟匹配缩小人手示教与机器人执行差异。对遥操作命令用独立接口记录 operator intent 和 controller accepted command。模仿执行控制量通常选择与部署可下发命令同语义的已接受动作，同时保管原始指令供诊断。

## 时间与坐标对齐

原始记录保存设备时钟、主机单调时钟、序号及校准版本。可以通过同步脉冲拟合 t_host≈a·t_dev+b，并单独统计漂移残差。观测因果对齐以采集时间不晚于锚点为约束。对稀疏丢帧用最大时龄保护。离线用前后两帧插值本体状态时，必须验证部署有同样的缓冲和延迟条件，否则使用只依赖过去帧的同一处理流程。

```text
frame    camera_id, capture_ns, receive_ns, sequence, calibration_id
state    source_ns, q, dq, gripper, fault_bits
command  issue_ns, accept_ns, deadline_ns, requested, executed, controller_mode
episode  uuid, scene, operator, robot_id, schema_version, success, end_reason
sample   images[T_obs,N_cam,C,H_img,W_img], q[T_obs,D_q],
         action[H,D_a], valid[H], source_episode, t_anchor
```

相对末端动作应声明是沿局部轴还是基座轴。若 T_base_tool 表示工具到基座，身体坐标增量满足 T_next=T_now·ΔT_body，所以 ΔT_body=T_now⁻¹·T_next。基座坐标左乘则 T_next=ΔT_base·T_now，两者只在特殊情况下相同。旋转方向与四元数符号先规约，慢放录制回合验证正轴、单位与软限位。通过 [手眼标定实验室](#/lab/hand-eye-calibration)复核变换链，标定过程见[[post:camera-model-calibration-geometry|R2 相机标定]]。

## 构造样本、版本和许可边界

```text
# 伪代码：以实际策略的时钟周期生成锚点
for episode in split_by_scene_operator_and_session(logs):
    for t in episode.control_ticks:
        image ← latest_frame_at_or_before(t)
        state ← latest_state_at_or_before(t)
        if any_stream_too_old(image, state): continue
        actions, mask ← accepted_actions_in_episode(t, horizon=H)
        emit(images, state, actions, mask, calibration_hash)
fit_normalization(train_only)
```

写出每个阶段的计数：原始回合、同步失败、拒绝命令、接管片段、有效监督步及各策略可用回合。丢帧会集中在特定相机或动作阶段，按阶段查看淘汰率。训练和验证按回合及场景分组，切片和增强只能在分组之后做。若从同一演示派生不同视图，保留来源簇避免泄漏。动作方向或固定时延错配最容易出现在快交互，可用校时脉冲与已知命令阶跃定位，而不要仅靠闭环成功率倒推。

原始 [UMI 代码与数据说明](https://github.com/real-stanford/universal_manipulation_interface)、[LeRobot 数据格式](https://huggingface.co/docs/lerobot/lerobot-dataset-v3)、[LeRobot 论文](#/papers?kind=paper&target=pub-lerobot-2026)提供落盘入口。[MimicGen](#/papers?kind=paper&target=pub-mimicgen-2023)按物体和子任务重用演示，合成数据沿用来源分组，不能代替实机对齐和持出测试。可结合 [ROS 机械臂课程](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CROS%E6%9C%BA%E6%A2%B0%E8%87%82%E5%BC%80%E5%8F%91%E8%A7%86%E9%A2%91%E6%95%99%E7%A8%8B)与[[post:robot-learning-end-to-end-case|端到端示例]]实践。
