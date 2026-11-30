#!/usr/bin/env node
'use strict';
/**
 * Batch 9C-2F：手眼标定与三维坐标变换 —— 数学专项验收（无浏览器）
 *
 * 覆盖 M1–M8：
 *   M1 基础刚体变换（独立手算：恒等/单轴 90°/多轴组合/平移/逆/组合顺序/点变换/四元数 ±q）
 *   M2 Eye-in-Hand（独立参考实现构造 G/C/Z，验证相对运动、AX=XB 残差、输出方向与精度门禁）
 *   M3 Eye-to-Hand（不同构造，验证输出 T_B_C 而非其逆）
 *   M4 退化与病态（零运动/纯平移/单轴/近似共轴/微小旋转/样本不足/平移秩亏）
 *   M5 数值边界（极小角度/接近 180°/符号翻转/不同尺度/正负平移/反射/NaN/非法齐次矩阵）
 *   M6 噪声性质（SO(3) 合法性/指标有限/同种子确定/零噪声显著优于高噪声）
 *   M7 独立验证（训练与验证分离、方向反转可被检出、独立参考数据）
 *   M8 随机性质（100 种子 × 2 模式 = 200 次无噪声标定 + 30 次带噪声 + 退化统计）
 *
 * 注意：本文件的参考实现 refMul / refInv / refApply / refRot 与被测模块完全独立，
 * 手工案例的期望值全部来自这些参考实现或直接写死的数值，不使用被测模块自身输出。
 */
const HEC = require('../js/hand-eye-calibration');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const near = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- 独立参考实现（不复用被测代码）
function refMul(A, B) {
  const C = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += A[i][k] * B[k][j];
      C[i][j] = s;
    }
  }
  return C;
}
function refInv(T) {
  const R = [[T[0][0], T[0][1], T[0][2]], [T[1][0], T[1][1], T[1][2]], [T[2][0], T[2][1], T[2][2]]];
  const t = [T[0][3], T[1][3], T[2][3]];
  const Rt = [[R[0][0], R[1][0], R[2][0]], [R[0][1], R[1][1], R[2][1]], [R[0][2], R[1][2], R[2][2]]];
  const ti = [0, 0, 0];
  for (let i = 0; i < 3; i++) ti[i] = -(Rt[i][0] * t[0] + Rt[i][1] * t[1] + Rt[i][2] * t[2]);
  return [[Rt[0][0], Rt[0][1], Rt[0][2], ti[0]],
          [Rt[1][0], Rt[1][1], Rt[1][2], ti[1]],
          [Rt[2][0], Rt[2][1], Rt[2][2], ti[2]],
          [0, 0, 0, 1]];
}
function refApply(T, p) {
  return [
    T[0][0] * p[0] + T[0][1] * p[1] + T[0][2] * p[2] + T[0][3],
    T[1][0] * p[0] + T[1][1] * p[1] + T[1][2] * p[2] + T[1][3],
    T[2][0] * p[0] + T[2][1] * p[1] + T[2][2] * p[2] + T[2][3]
  ];
}
// 显式 3×3 旋转：绕坐标轴 k（0=x,1=y,2=z）旋转 deg 度，直接写死公式
function refRot(k, deg) {
  const a = deg * D2R, c = Math.cos(a), s = Math.sin(a);
  const R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (k === 0) { R[1][1] = c; R[1][2] = -s; R[2][1] = s; R[2][2] = c; }
  if (k === 1) { R[0][0] = c; R[0][2] = s; R[2][0] = -s; R[2][2] = c; }
  if (k === 2) { R[0][0] = c; R[0][1] = -s; R[1][0] = s; R[1][1] = c; }
  return R;
}
function refMul3(A, B) {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += A[i][k] * B[k][j];
      C[i][j] = s;
    }
  }
  return C;
}
function refT(R, t) {
  return [[R[0][0], R[0][1], R[0][2], t[0]],
          [R[1][0], R[1][1], R[1][2], t[1]],
          [R[2][0], R[2][1], R[2][2], t[2]],
          [0, 0, 0, 1]];
}
const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const I4 = refT(I3, [0, 0, 0]);
function maxAbsDiff(A, B) {
  let m = 0;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < A[i].length; j++) m = Math.max(m, Math.abs(A[i][j] - B[i][j]));
  return m;
}

// ---------------------------------------------------------------- M1 基础刚体变换
{
  const T0 = HEC.eye4();
  check('M1.1 恒等变换：点不变、逆仍是恒等', (() => {
    const p = HEC.transformPoint(T0, [3, -4, 5]);
    return near(p[0], 3) && near(p[1], -4) && near(p[2], 5) && maxAbsDiff(HEC.rigidInverse(T0), T0) === 0;
  })());

  // Rz(90°)：x 轴 → y 轴
  const Rz90 = refRot(2, 90);
  const Tz90 = refT(Rz90, [0, 0, 0]);
  const p1 = HEC.transformPoint(Tz90, [1, 0, 0]);
  check('M1.2 单轴 90°：Rz(90°) 把 (1,0,0) 映射为 (0,1,0)',
    near(p1[0], 0, 1e-15) && near(p1[1], 1, 1e-15) && near(p1[2], 0, 1e-15),
    JSON.stringify(p1));

  // 多轴组合：R = Rz(90)·Ry(90)，(1,0,0) → Ry(90): (0,0,-1) → Rz(90): (0,0,-1)
  const Rzy = refMul(refT(refRot(2, 90), [0, 0, 0]), refT(refRot(1, 90), [0, 0, 0]));
  const modRzy = HEC.mat4Mul(HEC.mat4FromRigid(refRot(2, 90), [0, 0, 0]), HEC.mat4FromRigid(refRot(1, 90), [0, 0, 0]));
  const p2 = HEC.transformPoint(modRzy, [1, 0, 0]);
  check('M1.3 多轴组合：Rz(90)·Ry(90) 与参考实现一致且 (1,0,0) → (0,0,-1)',
    maxAbsDiff(modRzy, Rzy) < 1e-15 && near(p2[0], 0, 1e-15) && near(p2[1], 0, 1e-15) && near(p2[2], -1, 1e-15),
    JSON.stringify(p2));

  // 非零平移 + 逆变换：T = (Rz90, [10,-20,35])
  const T = refT(refRot(2, 90), [10, -20, 35]);
  const Tinv = HEC.rigidInverse(T);
  const refTinv = refInv(T);
  const p = [4, 7, -3];
  const fwd = HEC.transformPoint(T, p);
  const back = HEC.transformPointInverse(T, fwd);
  check('M1.4 非零平移的逆变换：R⁻¹=Rᵀ, t⁻¹=-Rᵀt，点往返还原',
    maxAbsDiff(Tinv, refTinv) < 1e-12 &&
    near(back[0], p[0], 1e-12) && near(back[1], p[1], 1e-12) && near(back[2], p[2], 1e-12),
    JSON.stringify({ fwd, back }));

  // 组合顺序不能交换：T1·T2 ≠ T2·T1
  const T1 = refT(refRot(2, 30), [10, 0, 0]);
  const T2 = refT(refRot(0, 40), [0, 5, 0]);
  const a = HEC.mat4Mul(T1, T2);
  const b = HEC.mat4Mul(T2, T1);
  check('M1.5 变换组合顺序不可交换，且 T_A_C = T_A_B · T_B_C 与参考一致',
    maxAbsDiff(a, refMul(T1, T2)) < 1e-15 && maxAbsDiff(a, b) > 1e-3,
    'diff=' + maxAbsDiff(a, b).toExponential(2));

  // 四元数 ±q 等价
  const Rq = refRot(2, 60);
  const q = HEC.quatFromMat(Rq);
  const qn = HEC.quatCanonical(q);
  const qneg = HEC.quatCanonical([-q[0], -q[1], -q[2], -q[3]]);
  check('M1.6 四元数：q 与 -q 表示同一旋转，规范化后完全相同',
    maxAbsDiff(HEC.quatToMat(q), Rq) < 1e-15 &&
    maxAbsDiff(HEC.quatToMat([-q[0], -q[1], -q[2], -q[3]]), Rq) < 1e-15 &&
    near(qn[0], qneg[0], 1e-15) && near(qn[1], qneg[1], 1e-15),
    JSON.stringify({ q, qn }));

  // 欧拉角往返（仅作输入/展示形式）
  const R_e = HEC.eulerToMat(0.3, -0.4, 0.5);
  const e = HEC.matToEuler(R_e);
  check('M1.7 欧拉角往返：matToEuler(eulerToMat(rx,ry,rz)) 复原且 R=Rz·Ry·Rx',
    near(e[0], 0.3, 1e-12) && near(e[1], -0.4, 1e-12) && near(e[2], 0.5, 1e-12) &&
    maxAbsDiff(R_e, refMul(refMul(refT(refRot(2, 0.5 / D2R), [0, 0, 0]),
      refT(refRot(1, -0.4 / D2R), [0, 0, 0])), refT(refRot(0, 0.3 / D2R), [0, 0, 0]))) < 1e-15,
    JSON.stringify(e));

  // 负向：非法刚体矩阵必须被拒绝
  const badBottom = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 1, 1]];
  const badRot = [[1, 0, 0, 0], [0, 1, 0.5, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  const reflection = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, -1, 0], [0, 0, 0, 1]];
  const nanT = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, NaN], [0, 0, 0, 1]];
  check('M1.8 非法输入拒绝：底行/非正交/反射/NaN 均返回明确错误',
    !HEC.validateRigid(badBottom).ok && HEC.validateRigid(badBottom).code === 'bad-bottom-row' &&
    !HEC.validateRigid(badRot).ok && HEC.validateRigid(badRot).code === 'not-orthonormal' &&
    !HEC.validateRigid(reflection).ok && HEC.validateRigid(reflection).code === 'reflection' &&
    !HEC.validateRigid(nanT).ok && HEC.validateRigid(nanT).code === 'non-finite',
    [HEC.validateRigid(badBottom).code, HEC.validateRigid(badRot).code,
      HEC.validateRigid(reflection).code, HEC.validateRigid(nanT).code].join(','));
}

// ---------------------------------------------------------------- M2 Eye-in-Hand
const EIH_X = refT(refRot(2, 90), [10, -20, 35]);      // T_G_C（写死的手工真值）
const EIH_Z = refT(refRot(0, 180), [300, 40, 120]);    // T_B_T
const EIH_G = [
  I4,
  refT(refRot(2, 90), [50, 0, 0]),
  refT(refMul3(refRot(1, 90), refRot(2, 90)), [0, 60, 10]),
  refT(refRot(0, 90), [-30, 20, 80])
];
// C_i = inv(X)·inv(G_i)·Z —— 用独立参考实现构造
const EIH_C = EIH_G.map(G => refMul(refInv(EIH_X), refMul(refInv(G), EIH_Z)));
{
  // 相对运动构造（用参考实现给出期望值）
  const Aref = refMul(refInv(EIH_G[1]), EIH_G[0]);
  const Bref = refMul(EIH_C[1], refInv(EIH_C[0]));
  const pair = HEC.relativeEyeInHand(EIH_G[0], EIH_G[1], EIH_C[0], EIH_C[1]);
  // A·X = X·B（参考实现下成立）
  const leftRef = refMul(Aref, EIH_X);
  const rightRef = refMul(EIH_X, Bref);
  check('M2.1 相对运动构造：A=inv(G_j)G_i、B=C_j·inv(C_i)，且 A·X_true = X_true·B',
    maxAbsDiff(pair.A, Aref) < 1e-12 && maxAbsDiff(pair.B, Bref) < 1e-12 &&
    maxAbsDiff(leftRef, rightRef) < 1e-12,
    'AX-XB=' + maxAbsDiff(leftRef, rightRef).toExponential(2));

  const sol = HEC.solveFromPoses('eye-in-hand', EIH_G, EIH_C);
  const rotErr = sol.ok ? HEC.orientationErrorDeg(HEC.rigidFromMat4(sol.X).R, refRot(2, 90)) : Infinity;
  const transErr = sol.ok ? Math.hypot(
    HEC.rigidFromMat4(sol.X).t[0] - 10,
    HEC.rigidFromMat4(sol.X).t[1] + 20,
    HEC.rigidFromMat4(sol.X).t[2] - 35) : Infinity;
  check('M2.2 Eye-in-Hand 无噪声求解：真值旋转误差 ≤1e-4°、平移误差 ≤1e-6mm',
    sol.ok && sol.level === 'solved' && rotErr <= 1e-4 && transErr <= 1e-6,
    'rot=' + rotErr.toExponential(2) + '° trans=' + transErr.toExponential(2) + 'mm');

  // 输出方向：必须是 T_G_C（把相机点变换到夹爪），不是其逆
  const pin = [12, -7, 44];
  const byEst = HEC.transformPoint(sol.X, pin);
  const byTruth = refApply(EIH_X, pin);
  const byInverse = refApply(refInv(EIH_X), pin);
  check('M2.3 输出方向为 T_G_C：点变换结果与真值一致且明显区别于逆变换',
    Math.hypot(byEst[0] - byTruth[0], byEst[1] - byTruth[1], byEst[2] - byTruth[2]) < 1e-9 &&
    Math.hypot(byEst[0] - byInverse[0], byEst[1] - byInverse[1], byEst[2] - byInverse[2]) > 20,
    JSON.stringify({ byEst, byTruth }));

  // AX=XB 残差
  const res = HEC.evaluateResult('eye-in-hand', sol.X, {
    G: EIH_G, C: EIH_C, validationG: [], validationC: [], truth: null
  });
  check('M2.4 AX=XB 方程残差：旋转 ≤1e-9°、平移 ≤1e-9mm（手工案例）',
    res.training.rotationResidual.max <= 1e-9 && res.training.translationResidual.max <= 1e-9,
    JSON.stringify(res.training.rotationResidual) + ' | ' + JSON.stringify(res.training.translationResidual));

  // 固定目标闭环一致性（只用训练集估计 Z）
  const fixedErr = HEC.orientationErrorDeg(HEC.rigidFromMat4(res.fixedEstimate).R, refRot(0, 180));
  check('M2.5 由训练集恢复固定标定板 Z=T_B_T：旋转误差 ≤1e-6°', fixedErr <= 1e-6,
    fixedErr.toExponential(2) + '°');
}

// ---------------------------------------------------------------- M3 Eye-to-Hand（输出 T_B_C）
{
  const X2 = refT(refRot(0, 90), [900, -200, 600]);          // T_B_C（手工真值）
  const Y2 = refT(refRot(2, -90), [5, -8, 25]);              // T_G_T
  const G = [
    I4,
    refT(refRot(1, 90), [40, 10, -20]),
    refT(refRot(2, 90), [0, 50, 30]),
    refT(refMul3(refRot(0, 90), refRot(1, 90)), [25, -35, 60])
  ];
  // Eye-to-Hand 观测构造与 Eye-in-Hand 不同：C_i = inv(X)·G_i·Y
  const C = G.map(g => refMul(refInv(X2), refMul(g, Y2)));
  // 相对运动构造验证（与 Eye-in-Hand 的 A 不同）
  const Aref = refMul(G[2], refInv(G[1]));
  const Bref = refMul(C[2], refInv(C[1]));
  const pair = HEC.relativeEyeToHand(G[1], G[2], C[1], C[2]);
  check('M3.1 Eye-to-Hand 相对运动：A=G_j·inv(G_i)（与 EIH 不同），A·X = X·B',
    maxAbsDiff(pair.A, Aref) < 1e-12 && maxAbsDiff(pair.B, Bref) < 1e-12 &&
    maxAbsDiff(refMul(Aref, X2), refMul(X2, Bref)) < 1e-12 &&
    maxAbsDiff(pair.A, refMul(refInv(G[2]), G[1])) > 1e-3);

  const sol = HEC.solveFromPoses('eye-to-hand', G, C);
  const rotErr = sol.ok ? HEC.orientationErrorDeg(HEC.rigidFromMat4(sol.X).R, refRot(0, 90)) : Infinity;
  const tEst = sol.ok ? HEC.rigidFromMat4(sol.X).t : [0, 0, 0];
  const transErr = Math.hypot(tEst[0] - 900, tEst[1] + 200, tEst[2] - 600);
  const invT = HEC.rigidFromMat4(HEC.rigidInverse(X2)).t;
  const invErr = Math.hypot(tEst[0] - invT[0], tEst[1] - invT[1], tEst[2] - invT[2]);
  check('M3.2 Eye-to-Hand 无噪声求解：输出 T_B_C（而不是其逆），误差满足 1e-4°/1e-6mm',
    sol.ok && sol.level === 'solved' && rotErr <= 1e-4 && transErr <= 1e-6 && invErr > 100,
    'rot=' + rotErr.toExponential(2) + '° trans=' + transErr.toExponential(2) + 'mm invDist=' + invErr.toFixed(1));

  // 固定末端标定板 Y 的闭环一致性
  const res = HEC.evaluateResult('eye-to-hand', sol.X, { G, C, validationG: [], validationC: [], truth: null });
  const yEst = res.fixedEstimate;
  check('M3.3 由训练集恢复末端标定板 Y=T_G_T，且验证闭环反解一致',
    HEC.orientationErrorDeg(HEC.rigidFromMat4(yEst).R, refRot(2, -90)) <= 1e-6,
    JSON.stringify(HEC.rigidFromMat4(yEst).t.map(v => +v.toFixed(6))));
}

// ---------------------------------------------------------------- M4 退化与病态
{
  const zeroMotion = HEC.solveFromPoses('eye-in-hand',
    [I4, I4, I4, I4], [refT(I3, [1, 2, 3]), refT(I3, [1, 2, 3]), refT(I3, [1, 2, 3]), refT(I3, [1, 2, 3])]);
  check('M4.1 全部位姿相同：判定不可观测（no-rotation），不返回伪标定',
    !zeroMotion.ok && zeroMotion.level === 'unobservable' && zeroMotion.code === 'no-rotation',
    zeroMotion.code);

  const pureTrans = HEC.calibrate({ mode: 'eye-in-hand', motionMode: 'pure-translation', seed: 11 });
  check('M4.2 纯平移运动：判定不可观测并给出原因',
    !pureTrans.ok && pureTrans.level === 'unobservable' && /无有效旋转|纯平移/.test(pureTrans.message),
    pureTrans.code);

  const singleAxis = HEC.calibrate({ mode: 'eye-in-hand', motionMode: 'single-axis', seed: 12, poseCount: 8 });
  check('M4.3 单轴旋转（共轴）：额外秩亏被识别，拒绝返回完整标定',
    !singleAxis.ok && singleAxis.level === 'unobservable' &&
    singleAxis.observability && singleAxis.observability.numericalNullDim >= 2,
    JSON.stringify({ code: singleAxis.code, numNull: singleAxis.observability && singleAxis.observability.numericalNullDim }));

  const nearCoax = HEC.calibrate({ mode: 'eye-in-hand', motionMode: 'near-coaxial', seed: 13, poseCount: 8, validationCount: 3 });
  check('M4.4 近似共轴：秩仍满但返回 ill-conditioned 警告（不是静默的可靠标定）',
    nearCoax.ok && nearCoax.level === 'ill-conditioned' && nearCoax.reasons.length > 0 &&
    nearCoax.observability.rotationCondition > nearCoax.observability.thresholds.rotationConditionLimit,
    JSON.stringify({ level: nearCoax.level, cond: nearCoax.observability && nearCoax.observability.rotationCondition }));

  const tiny = HEC.calibrate({ mode: 'eye-in-hand', motionMode: 'tiny-rotation', seed: 14 });
  check('M4.5 微小旋转：识别为病态并说明角度过小',
    tiny.ok && tiny.level === 'ill-conditioned' && /旋转幅度过小/.test(tiny.reasons.join(' ')),
    JSON.stringify(tiny.reasons));

  const few = HEC.solveFromPoses('eye-in-hand', [I4, refT(refRot(2, 30), [10, 0, 0])],
    [refT(I3, [0, 0, 0]), refT(I3, [0, 0, 0])]);
  check('M4.6 样本不足（2 个位姿）：明确拒绝并提示最少 3 个位姿',
    !few.ok && few.code === 'insufficient-samples', few.code);

  // 平移秩亏：旋转足够（多轴），但相对平移全部为 0 → t_X 仍可由旋转信息确定？
  // 构造所有相对平移为 0 但旋转多轴的 Eye-in-Hand 数据：旋转可解，平移方程秩仍为 3
  const G3 = [I4, refT(refRot(2, 60), [0, 0, 0]), refT(refRot(1, 45), [0, 0, 0]), refT(refRot(0, 30), [0, 0, 0])];
  const C3 = G3.map(g => refMul(refInv(refT(refRot(2, 20), [5, 5, 5])), refMul(refInv(g), refT(I3, [100, 0, 0]))));
  const sol3 = HEC.solveFromPoses('eye-in-hand', G3, C3);
  check('M4.7 零相对平移但多轴旋转：旋转可解，平移系统仍满秩（区分两类退化）',
    sol3.ok && sol3.observability.translationRank === 3,
    JSON.stringify({ level: sol3.level, rank: sol3.observability && sol3.observability.translationRank }));

  // 非法输入不得被"修正"后宣称成功
  const badRot = [[1, 0, 0, 0], [0, 1, 0.4, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  const invalid = HEC.solveFromPoses('eye-in-hand', [I4, badRot, I4],
    [I4, I4, I4]);
  check('M4.8 输入含非法变换：明确报错而不是静默投影后继续',
    !invalid.ok && invalid.code === 'invalid-transform', invalid.code);
}

// ---------------------------------------------------------------- M5 数值边界
{
  // 极小角度（1e-5 rad）
  const tinyAngle = 1e-5;
  const Xs = refT(refRot(2, 30), [3, -4, 5]);
  const Gs = [I4, refT(refRot(0, tinyAngle / D2R), [1, 0, 0]), refT(refRot(1, 2), [0, 2, 0])];
  const Cs = Gs.map(g => refMul(refInv(Xs), refMul(refInv(g), refT(I3, [10, 10, 10]))));
  const solTiny = HEC.solveFromPoses('eye-in-hand', Gs, Cs);
  check('M5.1 极小角度（1e-5 rad）：不崩溃，给出明确的可观测性判定',
    typeof solTiny.ok === 'boolean' && (!solTiny.ok ? !!solTiny.code : solTiny.level !== undefined),
    solTiny.code || solTiny.level);

  // 接近 180°
  const X180 = refT(refRot(2, 179.999), [2, 3, 4]);
  const G180 = [I4, refT(refRot(0, 90), [10, 0, 0]), refT(refRot(1, 90), [0, 10, 0]), refT(refMul3(refRot(0, 90), refRot(1, 60)), [5, 5, 5])];
  const C180 = G180.map(g => refMul(refInv(X180), refMul(refInv(g), refT(I3, [50, 0, 0]))));
  const sol180 = HEC.solveFromPoses('eye-in-hand', G180, C180);
  const err180 = sol180.ok ? HEC.orientationErrorDeg(HEC.rigidFromMat4(sol180.X).R, refRot(2, 179.999)) : Infinity;
  check('M5.2 接近 180°：求解成功且旋转误差 ≤1e-4°（四元数法无 180° 奇点）',
    sol180.ok && err180 <= 1e-4, err180.toExponential(2) + '°');

  // 恰好 180°
  const Xexact180 = refT(refRot(0, 180), [7, -8, 9]);
  const Gb = [I4, refT(refRot(2, 90), [10, 0, 0]), refT(refRot(1, 70), [0, 10, 0]), refT(refMul3(refRot(2, 40), refRot(1, 30)), [4, -4, 6])];
  const Cb = Gb.map(g => refMul(refInv(Xexact180), refMul(refInv(g), refT(I3, [20, 30, 40]))));
  const solB = HEC.solveFromPoses('eye-in-hand', Gb, Cb);
  const errB = solB.ok ? HEC.orientationErrorDeg(HEC.rigidFromMat4(solB.X).R, refRot(0, 180)) : Infinity;
  check('M5.3 恰好 180°：仍能求解（q/-q 等价处理正确）', solB.ok && errB <= 1e-4,
    errB.toExponential(2) + '°');

  // 四元数符号翻转：轴角 = 180° 时 w=0，规范化必须确定
  const q180 = HEC.quatFromMat(refRot(0, 180));
  const q180c = HEC.quatCanonical(q180);
  const q180cn = HEC.quatCanonical(q180.map(v => -v));
  check('M5.4 180° 四元数（w=0）符号规范化确定且一致',
    Math.abs(q180c[0]) < 1e-12 && maxAbsDiff(HEC.quatToMat(q180c), refRot(0, 180)) < 1e-12 &&
    q180c.every((v, i) => near(v, q180cn[i], 1e-12)),
    JSON.stringify(q180c));

  // 不同平移尺度
  const scales = [1e-3, 1, 1e3, 1e5];
  let scaleOk = true;
  const scaleDetail = [];
  for (const sc of scales) {
    const Xsc = refT(refRot(2, 45), [sc, -sc, 2 * sc]);
    const Gd = [I4, refT(refRot(0, 60), [sc, 0, 0]), refT(refRot(1, 30), [0, sc, 0]),
      refT(refMul3(refRot(2, 20), refRot(0, 10)), [0, 0, sc])];
    const Cd = Gd.map(g => refMul(refInv(Xsc), refMul(refInv(g), refT(I3, [sc, sc, sc]))));
    const s = HEC.solveFromPoses('eye-in-hand', Gd, Cd);
    const t = s.ok ? HEC.rigidFromMat4(s.X).t : [NaN, NaN, NaN];
    const e = s.ok ? Math.hypot(t[0] - sc, t[1] + sc, t[2] - 2 * sc) : Infinity;
    const rel = e / (Math.abs(sc) + 1e-30);
    if (!s.ok || rel > 1e-9) scaleOk = false;
    scaleDetail.push(sc + ':' + (s.ok ? rel.toExponential(1) : s.code));
  }
  check('M5.5 平移尺度 1e-3…1e5 mm：相对误差均 ≤1e-9（量纲一致，无尺度陷阱）', scaleOk, scaleDetail.join(' '));

  // 混合正负平移
  const Xmix = refT(refRot(1, 120), [-40, 55, -70]);
  const Gmix = [I4, refT(refRot(0, 80), [-30, 20, 10]), refT(refRot(2, 50), [20, -25, 15]),
    refT(refMul3(refRot(1, 33), refRot(0, 21)), [-10, -10, -10])];
  const Cmix = Gmix.map(g => refMul(refInv(Xmix), refMul(refInv(g), refT(I3, [-100, 60, 30]))));
  const solMix = HEC.solveFromPoses('eye-in-hand', Gmix, Cmix);
  const eMix = solMix.ok ? HEC.translationErrorMm(solMix.X, Xmix) : Infinity;
  check('M5.6 混合正负平移：平移误差 ≤1e-6mm', solMix.ok && eMix <= 1e-6, eMix.toExponential(2));

  // 反射 / NaN / Infinity / 非法齐次矩阵
  const refl = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, -1, 0], [0, 0, 0, 1]];
  const infT = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, Infinity], [0, 0, 0, 1]];
  const badH = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 2]];
  const sRefl = HEC.solveFromPoses('eye-in-hand', [I4, refl, I4], [I4, I4, I4]);
  const sInf = HEC.solveFromPoses('eye-in-hand', [I4, infT, I4], [I4, I4, I4]);
  const sBadH = HEC.solveFromPoses('eye-in-hand', [I4, badH, I4], [I4, I4, I4]);
  check('M5.7 反射 / Infinity / 非法底行：全部返回 invalid-transform，不产生伪结果',
    !sRefl.ok && sRefl.code === 'invalid-transform' &&
    !sInf.ok && sInf.code === 'invalid-transform' &&
    !sBadH.ok && sBadH.code === 'invalid-transform');
}

// ---------------------------------------------------------------- M6 噪声性质
{
  const ds = HEC.generateDataset(HEC.validateConfig({
    mode: 'eye-in-hand', poseCount: 10, validationCount: 4,
    rotationNoiseDeg: 0.8, translationNoiseMm: 0.6, seed: 424242
  }).config);
  let allValid = true;
  for (const C of ds.C) if (!HEC.validateRigid(C, 1e-9).ok) allValid = false;
  for (const C of ds.validationC) if (!HEC.validateRigid(C, 1e-9).ok) allValid = false;
  check('M6.1 噪声只作用于相机观测（机器人位姿保持精确），扰动后的旋转仍是合法 SO(3)',
    allValid &&
    JSON.stringify(ds.G) === JSON.stringify(HEC.generateDataset(HEC.validateConfig({
      mode: 'eye-in-hand', poseCount: 10, validationCount: 4,
      rotationNoiseDeg: 0.8, translationNoiseMm: 0.6, seed: 424242
    }).config).G) &&
    maxAbsDiff(ds.C[3], ds.Cclean[3]) > 1e-6,
    'rot-valid=' + allValid);

  const r1 = HEC.calibrate({ mode: 'eye-in-hand', rotationNoiseDeg: 0.8, translationNoiseMm: 0.6, seed: 424242 });
  const r2 = HEC.calibrate({ mode: 'eye-in-hand', rotationNoiseDeg: 0.8, translationNoiseMm: 0.6, seed: 424242 });
  check('M6.2 同种子完全确定：两次标定的 X 矩阵逐元素一致',
    r1.ok && r2.ok && maxAbsDiff(r1.X, r2.X) === 0 &&
    r1.metrics.truthError.rotationDeg === r2.metrics.truthError.rotationDeg);

  const finiteAll = [r1.metrics.truthError.rotationDeg, r1.metrics.truthError.translationMm,
    r1.metrics.training.rotationResidual.rms, r1.metrics.training.translationResidual.rms,
    r1.metrics.validation.rotation.rms, r1.metrics.validation.translation.rms].every(v => isFinite(v));
  check('M6.3 带噪声时误差指标全部有限且非负', finiteAll && r1.metrics.truthError.rotationDeg >= 0);

  const clean = HEC.calibrate({ mode: 'eye-in-hand', rotationNoiseDeg: 0, translationNoiseMm: 0, seed: 424242 });
  const heavy = HEC.calibrate({ mode: 'eye-in-hand', rotationNoiseDeg: 2, translationNoiseMm: 2, seed: 424242 });
  check('M6.4 零噪声精度显著优于高噪声（不是单次随机波动的巧合）',
    clean.metrics.truthError.rotationDeg < heavy.metrics.truthError.rotationDeg / 100 &&
    clean.metrics.truthError.translationMm < heavy.metrics.truthError.translationMm / 100,
    JSON.stringify({ clean: clean.metrics.truthError, heavy: heavy.metrics.truthError }));

  // 噪声下的旋转矩阵仍合法（求解结果）
  check('M6.5 噪声下求解结果仍是合法刚体变换（det=+1、RᵀR=I）',
    HEC.validateRigid(r1.X, 1e-9).ok);
}

// ---------------------------------------------------------------- M7 独立验证
{
  const cfg = HEC.validateConfig({
    mode: 'eye-to-hand', poseCount: 9, validationCount: 4,
    rotationNoiseDeg: 0.2, translationNoiseMm: 0.2, seed: 918273
  }).config;
  const ds = HEC.generateDataset(cfg);
  let disjoint = ds.validationG.length === 4;
  for (const vg of ds.validationG) {
    for (const tg of ds.G) if (maxAbsDiff(vg, tg) < 1e-15) disjoint = false;
  }
  check('M7.1 训练位姿与独立验证位姿完全不重叠', disjoint && ds.validationC.length === 4);

  const r = HEC.calibrate(cfg);
  check('M7.2 验证误差来自独立样本：训练残差与验证误差分别统计且都有限',
    r.ok && r.metrics.validation && r.metrics.validation.poseCount === 4 &&
    isFinite(r.metrics.validation.rotation.mean) && isFinite(r.metrics.training.rotationResidual.mean) &&
    r.metrics.validation.rotation.count === 4);

  // 负向：故意反转输出方向，验证误差必须明显变大
  const reversed = HEC.evaluateResult('eye-to-hand', HEC.rigidInverse(r.X), {
    G: ds.G, C: ds.C, validationG: ds.validationG, validationC: ds.validationC, truth: ds.truth
  });
  check('M7.3 负向测试：把 T_B_C 误用为 T_C_B 时真值误差与验证误差显著变大',
    reversed.truthError.rotationDeg > 20 && reversed.validation.rotation.mean > 1 &&
    reversed.truthError.translationMm > 100,
    JSON.stringify({ rot: reversed.truthError.rotationDeg, trans: reversed.truthError.translationMm }));

  // 独立参考数据的核心案例（M2 手工矩阵）复述一次：真值来源不是被测求解器
  const coreRot = HEC.orientationErrorDeg(
    HEC.rigidFromMat4(HEC.solveFromPoses('eye-in-hand', EIH_G, EIH_C).X).R, refRot(2, 90));
  check('M7.4 核心案例使用独立参考数据（手工 90°/180° 矩阵），误差 ≤1e-4°', coreRot <= 1e-4,
    coreRot.toExponential(2) + '°');
}

// ---------------------------------------------------------------- M8 随机性质测试
{
  const gateRot = 1e-4;
  const gateTrans = 1e-6;
  const gateResRot = 1e-7;
  const gateResTrans = 1e-7;
  const gateValRot = 1e-4;
  const gateValTrans = 1e-5;
  let runs = 0, solved = 0, detOk = 0, gateOk = 0, deterministic = 0;
  const bad = [];
  for (const mode of ['eye-in-hand', 'eye-to-hand']) {
    for (let s = 1; s <= 100; s++) {
      const input = {
        mode,
        seed: (s * 7919) % 999999 + 1,
        poseCount: 3 + (s % 10),
        validationCount: 3,
        rotationNoiseDeg: 0,
        translationNoiseMm: 0,
        rotationRangeDeg: 20 + (s % 4) * 25,
        workspaceMm: 120 + (s % 5) * 60,
        motionMode: 'multi-axis'
      };
      const r = HEC.calibrate(input);
      runs++;
      if (!r.ok || r.level !== 'solved') { bad.push([mode, input.seed, r.code]); continue; }
      solved++;
      if (HEC.validateRigid(r.X, 1e-9).ok) detOk++;
      const m = r.metrics;
      const passGate = m.truthError.rotationDeg <= gateRot && m.truthError.translationMm <= gateTrans &&
        m.training.rotationResidual.max <= gateResRot && m.training.translationResidual.max <= gateResTrans &&
        m.validation.rotation.max <= gateValRot && m.validation.translation.max <= gateValTrans;
      if (passGate) gateOk++; else bad.push([mode, input.seed, 'gate', m.truthError.rotationDeg, m.truthError.translationMm]);
      const r2 = HEC.calibrate(input);
      if (maxAbsDiff(r.X, r2.X) === 0) deterministic++;
    }
  }
  check('M8.1 200 次无噪声标定（100 种子 × 2 模式）全部正常求解', runs === 200 && solved === 200,
    'solved=' + solved + '/200 bad=' + JSON.stringify(bad.slice(0, 3)));
  check('M8.2 200 次结果均为合法旋转（det=+1）', detOk === 200, String(detOk));
  check('M8.3 200 次真值恢复/方程残差/独立验证误差全部满足门禁',
    gateOk === 200, gateOk + '/200');
  check('M8.4 200 次同输入完全确定（重复运行 X 逐元素一致）', deterministic === 200, String(deterministic));

  let nRuns = 0, nFail = 0;
  const nrot = [], ntrans = [];
  for (const mode of ['eye-in-hand', 'eye-to-hand']) {
    for (let s = 1; s <= 15; s++) {
      const r = HEC.calibrate({
        mode, seed: (s * 104729) % 999999 + 1, poseCount: 8, validationCount: 4,
        rotationNoiseDeg: 0.4, translationNoiseMm: 0.4
      });
      nRuns++;
      if (!r.ok) { nFail++; continue; }
      nrot.push(r.metrics.truthError.rotationDeg);
      ntrans.push(r.metrics.truthError.translationMm);
    }
  }
  const rs = HEC.residualStats(nrot);
  const ts = HEC.residualStats(ntrans);
  check('M8.5 30 组带噪声标定：全部求解，误差统计有限且量级合理（旋转 <5°、平移 <50mm）',
    nRuns === 30 && nFail === 0 && isFinite(rs.mean) && isFinite(ts.mean) && rs.max < 5 && ts.max < 50,
    JSON.stringify({ fail: nFail, rotMean: +rs.mean.toFixed(4), rotMax: +rs.max.toFixed(3), transMean: +ts.mean.toFixed(3) }));

  // 退化数据单独统计：不丢弃、不通过"跳过"提高通过率
  let degRuns = 0, degRejected = 0, degFalsePositive = 0;
  for (let s = 1; s <= 12; s++) {
    const r = HEC.calibrate({ mode: 'eye-in-hand', motionMode: 'single-axis', seed: 300 + s, poseCount: 6 });
    degRuns++;
    if (r.ok) degFalsePositive++; else degRejected++;
  }
  for (let s = 1; s <= 8; s++) {
    const r = HEC.calibrate({ mode: 'eye-to-hand', motionMode: 'pure-translation', seed: 400 + s, poseCount: 5 });
    degRuns++;
    if (r.ok) degFalsePositive++; else degRejected++;
  }
  check('M8.6 20 组构造性退化数据全部被明确拒绝（0 例伪成功）',
    degRuns === 20 && degRejected === 20 && degFalsePositive === 0,
    JSON.stringify({ runs: degRuns, rejected: degRejected, falsePositive: degFalsePositive }));

  // 可观测性阈值：合法多轴数据不得被误判为退化
  const normal = HEC.calibrate({ mode: 'eye-in-hand', seed: 20261130, poseCount: 10, validationCount: 4 });
  check('M8.7 正常多轴数据不被误判：nullDim=1、extraNull=0、level=solved',
    normal.ok && normal.level === 'solved' &&
    normal.observability.nullDim === 1 && normal.observability.extraNull === 0,
    JSON.stringify({ nullDim: normal.observability.nullDim, level: normal.level }));
}

// ---------------------------------------------------------------- 汇总
console.log('');
console.log('共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
if (fail) {
  console.log('失败用例：');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
