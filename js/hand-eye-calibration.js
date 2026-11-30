/* 手眼标定与三维刚体坐标变换 —— 纯计算模块（无 DOM、无网络、无 IO，可 Node require）
 *
 * 教学范围声明：
 *   本模块用合成机器人位姿与合成相机观测演示 SE(3) 刚体变换、Eye-in-Hand / Eye-to-Hand
 *   两种手眼配置与 AX=XB 数值求解。不实现真实机器人运动控制、相机内参标定、棋盘格图像
 *   识别或 PnP 位姿估计，不连接任何企业设备或标定文件，也不代表真实标定精度的验证结论。
 *
 * 记号与方向（全模块统一，禁止混用）：
 *   - 列向量、左乘齐次变换：p_A = T_A_B · p_B，T_A_B 把 B 系中的点变换到 A 系。
 *   - X = T_G_C 表示 Eye-in-Hand 待求手眼变换（相机 → 夹爪）。
 *   - X = T_B_C 表示 Eye-to-Hand 待求固定相机变换（相机 → 基座）。
 *   - 组合：T_A_C = T_A_B · T_B_C；逆：R⁻¹ = Rᵀ，t⁻¹ = -Rᵀt。
 *
 * 单位契约：
 *   - 平移：mm；旋转：rad；UI / 文档展示的旋转角度：degree。
 *   - 欧拉角仅用于输入与展示（约定 R = Rz(rz)·Ry(ry)·Rx(rx)，主动旋转、固定轴 X→Y→Z），
 *     标定核心求解只使用旋转矩阵与四元数。
 */
(function (global) {
  'use strict';

  var VERSION = 1;
  var DEG = Math.PI / 180;
  var RAD2DEG = 180 / Math.PI;
  var EPS = 1e-12;

  var MODES = ['eye-in-hand', 'eye-to-hand'];
  var MOTION_MODES = ['multi-axis', 'single-axis', 'near-coaxial', 'tiny-rotation', 'pure-translation'];
  var LEVELS = ['solved', 'ill-conditioned', 'unobservable'];

  // ---------------------------------------------------------------- 基础向量 / 矩阵
  function zeros(n, m) {
    var out = [];
    for (var i = 0; i < n; i++) {
      var row = [];
      for (var j = 0; j < m; j++) row.push(0);
      out.push(row);
    }
    return out;
  }

  function eye3() {
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  }

  function eye4() {
    return [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  }

  function cloneMat(A) {
    return A.map(function (row) { return row.slice(); });
  }

  function mat3Mul(A, B) {
    var C = zeros(3, 3);
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) {
        var s = 0;
        for (var k = 0; k < 3; k++) s += A[i][k] * B[k][j];
        C[i][j] = s;
      }
    }
    return C;
  }

  function mat3T(A) {
    return [[A[0][0], A[1][0], A[2][0]],
            [A[0][1], A[1][1], A[2][1]],
            [A[0][2], A[1][2], A[2][2]]];
  }

  function mat3Det(A) {
    return A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
      A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
      A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  }

  function mat3MulVec(A, v) {
    return [
      A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
      A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
      A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2]
    ];
  }

  function mat4Mul(A, B) {
    var C = zeros(4, 4);
    for (var i = 0; i < 4; i++) {
      for (var j = 0; j < 4; j++) {
        var s = 0;
        for (var k = 0; k < 4; k++) s += A[i][k] * B[k][j];
        C[i][j] = s;
      }
    }
    return C;
  }

  function vecAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function vecSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function vecScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function vecDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function vecNorm(a) { return Math.sqrt(vecDot(a, a)); }
  function vecCross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function vecNormalize(a) {
    var n = vecNorm(a);
    if (!isFinite(n) || n < EPS) return null;
    return [a[0] / n, a[1] / n, a[2] / n];
  }

  function allFinite(A) {
    if (!Array.isArray(A)) return false;
    for (var i = 0; i < A.length; i++) {
      var row = A[i];
      if (!Array.isArray(row)) return false;
      for (var j = 0; j < row.length; j++) {
        if (typeof row[j] !== 'number' || !isFinite(row[j])) return false;
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- 四元数（[w,x,y,z]）
  function quatNormalize(q) {
    var n = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (!isFinite(n) || n < EPS) return null;
    return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
  }

  function quatMul(a, b) {
    var aw = a[0], ax = a[1], ay = a[2], az = a[3];
    var bw = b[0], bx = b[1], by = b[2], bz = b[3];
    return [
      aw * bw - ax * bx - ay * by - az * bz,
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw
    ];
  }

  function quatConjugate(q) { return [q[0], -q[1], -q[2], -q[3]]; }

  // q 与 -q 表示同一旋转：统一取符号使 w ≥ 0（w ≈ 0 时取绝对值最大的分量 ≥ 0）
  function quatCanonical(q) {
    var out = q.slice();
    var pick = 0;
    for (var i = 1; i < 4; i++) if (Math.abs(out[i]) > Math.abs(out[pick])) pick = i;
    if (out[pick] < 0) for (var k = 0; k < 4; k++) out[k] = -out[k];
    return out;
  }

  function quatFromMat(R) {
    var tr = R[0][0] + R[1][1] + R[2][2];
    var q;
    if (tr > 0) {
      var s = Math.sqrt(tr + 1) * 2;
      q = [0.25 * s, (R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s];
    } else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) {
      var s1 = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2;
      q = [(R[2][1] - R[1][2]) / s1, 0.25 * s1, (R[0][1] + R[1][0]) / s1, (R[0][2] + R[2][0]) / s1];
    } else if (R[1][1] > R[2][2]) {
      var s2 = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2;
      q = [(R[0][2] - R[2][0]) / s2, (R[0][1] + R[1][0]) / s2, 0.25 * s2, (R[1][2] + R[2][1]) / s2];
    } else {
      var s3 = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2;
      q = [(R[1][0] - R[0][1]) / s3, (R[0][2] + R[2][0]) / s3, (R[1][2] + R[2][1]) / s3, 0.25 * s3];
    }
    return quatNormalize(q);
  }

  function quatToMat(q) {
    var w = q[0], x = q[1], y = q[2], z = q[3];
    return [
      [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
      [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
      [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]
    ];
  }

  function axisAngleToMat(axis, angle) {
    var n = vecNormalize(axis);
    if (!n || !isFinite(angle)) return null;
    var c = Math.cos(angle), s = Math.sin(angle), v = 1 - c;
    var x = n[0], y = n[1], z = n[2];
    return [
      [c + x * x * v, x * y * v - z * s, x * z * v + y * s],
      [y * x * v + z * s, c + y * y * v, y * z * v - x * s],
      [z * x * v - y * s, z * y * v + x * s, c + z * z * v]
    ];
  }

  // 返回 {axis, angle}；angle ∈ [0, π]，θ≈0 与 θ≈π 均稳定处理
  function matToAxisAngle(R) {
    if (!allFinite(R) || R.length !== 3) return null;
    var tr = R[0][0] + R[1][1] + R[2][2];
    var c = Math.max(-1, Math.min(1, (tr - 1) / 2));
    var s = 0.5 * Math.sqrt(
      Math.pow(R[2][1] - R[1][2], 2) + Math.pow(R[0][2] - R[2][0], 2) + Math.pow(R[1][0] - R[0][1], 2)
    );
    var angle = Math.atan2(s, c);
    if (angle < 1e-9) return { axis: [0, 0, 1], angle: 0 };
    if (Math.PI - angle < 1e-7) {
      // 接近 180°：由 R = 2nnᵀ - I 取对角与副对角符号恢复轴
      var xx = Math.max(0, (R[0][0] + 1) / 2);
      var yy = Math.max(0, (R[1][1] + 1) / 2);
      var zz = Math.max(0, (R[2][2] + 1) / 2);
      var ax = [Math.sqrt(xx), Math.sqrt(yy), Math.sqrt(zz)];
      if (ax[0] >= ax[1] && ax[0] >= ax[2]) {
        if (ax[0] < EPS) ax[0] = 1;
        if (R[0][1] < 0) ax[1] = -ax[1];
        if (R[0][2] < 0) ax[2] = -ax[2];
      } else if (ax[1] >= ax[2]) {
        if (ax[1] < EPS) ax[1] = 1;
        if (R[0][1] < 0) ax[0] = -ax[0];
        if (R[1][2] < 0) ax[2] = -ax[2];
      } else {
        if (ax[2] < EPS) ax[2] = 1;
        if (R[0][2] < 0) ax[0] = -ax[0];
        if (R[1][2] < 0) ax[1] = -ax[1];
      }
      return { axis: vecNormalize(ax) || [0, 0, 1], angle: Math.PI };
    }
    var axis = [
      (R[2][1] - R[1][2]) / (2 * s),
      (R[0][2] - R[2][0]) / (2 * s),
      (R[1][0] - R[0][1]) / (2 * s)
    ];
    var n = vecNormalize(axis);
    return { axis: n || [0, 0, 1], angle: angle };
  }

  // 约定：R = Rz(rz)·Ry(ry)·Rx(rx)（主动旋转、固定轴 X→Y→Z 依次施加）
  function eulerToMat(rx, ry, rz) {
    if (!isFinite(rx) || !isFinite(ry) || !isFinite(rz)) return null;
    var Rx = axisAngleToMat([1, 0, 0], rx);
    var Ry = axisAngleToMat([0, 1, 0], ry);
    var Rz = axisAngleToMat([0, 0, 1], rz);
    if (!Rx || !Ry || !Rz) return null;
    return mat3Mul(mat3Mul(Rz, Ry), Rx);
  }

  function matToEuler(R) {
    if (!allFinite(R) || R.length !== 3) return null;
    var sy = -R[2][0];
    sy = Math.max(-1, Math.min(1, sy));
    var ry = Math.asin(sy);
    var cy = Math.cos(ry);
    var rx, rz;
    if (Math.abs(cy) > 1e-8) {
      rx = Math.atan2(R[2][1], R[2][2]);
      rz = Math.atan2(R[1][0], R[0][0]);
    } else {
      rx = Math.atan2(-R[1][2], R[1][1]);
      rz = 0;
    }
    return [rx, ry, rz];
  }

  // SO(3) 测地角：θ = atan2(‖skew‖/2, (tr-1)/2)，全角度区间稳定
  function so3Angle(Ra, Rb) {
    var R = mat3Mul(mat3T(Ra), Rb);
    var tr = R[0][0] + R[1][1] + R[2][2];
    var c = Math.max(-1, Math.min(1, (tr - 1) / 2));
    var s = 0.5 * Math.sqrt(
      Math.pow(R[2][1] - R[1][2], 2) + Math.pow(R[0][2] - R[2][0], 2) + Math.pow(R[1][0] - R[0][1], 2)
    );
    return Math.atan2(s, c);
  }

  // 极分解投影：R_{k+1} = (R_k + R_k^{-ᵀ}) / 2，收敛到正交极因子。
  // 仅在‖RᵀR - I‖很小时视为浮点舍入修正；反射矩阵（det<0）直接拒绝，不做"修复"。
  function projectToSO3(R, tol) {
    var limit = tol === undefined ? 1e-6 : tol;
    if (!allFinite(R) || R.length !== 3 || R[0].length !== 3) {
      return { ok: false, code: 'invalid-rotation', message: '旋转矩阵必须是有限的 3×3 数组。' };
    }
    var orthoErr = 0;
    var RtR = mat3Mul(mat3T(R), R);
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) {
        orthoErr = Math.max(orthoErr, Math.abs(RtR[i][j] - (i === j ? 1 : 0)));
      }
    }
    if (orthoErr > Math.max(limit, 1e-3)) {
      return { ok: false, code: 'not-orthonormal', message: '旋转矩阵不满足 RᵀR = I（正交性误差 ' + orthoErr.toExponential(2) + '）。' };
    }
    if (mat3Det(R) <= 0) {
      return { ok: false, code: 'reflection', message: '矩阵行列式为负（反射），不是合法旋转。' };
    }
    var cur = cloneMat(R);
    var iter = 0;
    for (; iter < 8; iter++) {
      var inv = mat3T(cur);
      var det = mat3Det(cur);
      if (Math.abs(det) < EPS) {
        return { ok: false, code: 'singular', message: '旋转矩阵奇异，无法投影到 SO(3)。' };
      }
      var invT = mat3T(inv);
      var next = zeros(3, 3);
      for (var r = 0; r < 3; r++) {
        for (var c = 0; c < 3; c++) next[r][c] = 0.5 * (cur[r][c] + invT[r][c]);
      }
      var delta = 0;
      for (r = 0; r < 3; r++) for (c = 0; c < 3; c++) delta = Math.max(delta, Math.abs(next[r][c] - cur[r][c]));
      cur = next;
      if (delta < 1e-15) break;
    }
    if (mat3Det(cur) <= 0) {
      return { ok: false, code: 'reflection', message: '投影后行列式仍非正，拒绝使用该矩阵。' };
    }
    return { ok: true, R: cur, iterations: iter, correction: orthoErr };
  }

  // ---------------------------------------------------------------- 刚体变换
  function rigidFromMat4(T) {
    return {
      R: [[T[0][0], T[0][1], T[0][2]], [T[1][0], T[1][1], T[1][2]], [T[2][0], T[2][1], T[2][2]]],
      t: [T[0][3], T[1][3], T[2][3]]
    };
  }

  function mat4FromRigid(R, t) {
    return [
      [R[0][0], R[0][1], R[0][2], t[0]],
      [R[1][0], R[1][1], R[1][2], t[1]],
      [R[2][0], R[2][1], R[2][2], t[2]],
      [0, 0, 0, 1]
    ];
  }

  function rigidInverse(T) {
    var r = rigidFromMat4(T);
    var Rt = mat3T(r.R);
    var tInv = vecScale(mat3MulVec(Rt, r.t), -1);
    return mat4FromRigid(Rt, tInv);
  }

  function transformPoint(T, p) {
    var r = rigidFromMat4(T);
    var q = mat3MulVec(r.R, p);
    return [q[0] + r.t[0], q[1] + r.t[1], q[2] + r.t[2]];
  }

  function transformPointInverse(T, p) {
    var r = rigidFromMat4(T);
    var d = vecSub(p, r.t);
    return mat3MulVec(mat3T(r.R), d);
  }

  // 检查合法性：有限、4×4、底行 [0,0,0,1]、RᵀR≈I、det≈+1
  function validateRigid(T, tol) {
    var limit = tol === undefined ? 1e-6 : tol;
    if (!Array.isArray(T) || T.length !== 4) {
      return { ok: false, code: 'bad-shape', message: '刚体变换必须是 4×4 齐次矩阵。' };
    }
    for (var i = 0; i < 4; i++) {
      if (!Array.isArray(T[i]) || T[i].length !== 4) {
        return { ok: false, code: 'bad-shape', message: '刚体变换必须是 4×4 齐次矩阵。' };
      }
    }
    if (!allFinite(T)) {
      return { ok: false, code: 'non-finite', message: '刚体变换含非有限数值（NaN / Infinity）。' };
    }
    if (Math.abs(T[3][0]) > limit || Math.abs(T[3][1]) > limit ||
        Math.abs(T[3][2]) > limit || Math.abs(T[3][3] - 1) > limit) {
      return { ok: false, code: 'bad-bottom-row', message: '齐次矩阵最后一行必须是 [0,0,0,1]。' };
    }
    var r = rigidFromMat4(T);
    var RtR = mat3Mul(mat3T(r.R), r.R);
    var err = 0;
    for (i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) err = Math.max(err, Math.abs(RtR[i][j] - (i === j ? 1 : 0)));
    }
    if (err > limit) {
      return { ok: false, code: 'not-orthonormal', message: '旋转部分不满足 RᵀR = I（误差 ' + err.toExponential(2) + '）。' };
    }
    var det = mat3Det(r.R);
    if (det <= 0) {
      return { ok: false, code: 'reflection', message: '旋转部分行列式为负（反射），不是合法刚体变换。' };
    }
    if (Math.abs(det - 1) > Math.max(limit, 1e-6)) {
      return { ok: false, code: 'bad-det', message: '旋转部分行列式必须为 +1（当前 ' + det.toFixed(6) + '）。' };
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------- 对称矩阵 Jacobi 特征分解
  // 返回 {values: 升序, vectors: [列向量与 values 对应]}
  function jacobiEigenSym(Ain, n) {
    var A = cloneMat(Ain);
    var V = zeros(n, n);
    for (var i = 0; i < n; i++) V[i][i] = 1;
    var sweeps = 0;
    for (; sweeps < 80; sweeps++) {
      var off = 0;
      for (i = 0; i < n; i++) {
        for (var j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      }
      if (off < 1e-30) break;
      for (var p = 0; p < n - 1; p++) {
        for (var q = p + 1; q < n; q++) {
          if (Math.abs(A[p][q]) < 1e-300) continue;
          var theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
          var t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
          var c = 1 / Math.sqrt(t * t + 1);
          var s = t * c;
          for (var k = 0; k < n; k++) {
            var akp = A[k][p], akq = A[k][q];
            A[k][p] = c * akp - s * akq;
            A[k][q] = s * akp + c * akq;
          }
          for (k = 0; k < n; k++) {
            var apk = A[p][k], aqk = A[q][k];
            A[p][k] = c * apk - s * aqk;
            A[q][k] = s * apk + c * aqk;
          }
          for (k = 0; k < n; k++) {
            var vkp = V[k][p], vkq = V[k][q];
            V[k][p] = c * vkp - s * vkq;
            V[k][q] = s * vkp + c * vkq;
          }
        }
      }
    }
    var pairs = [];
    for (i = 0; i < n; i++) pairs.push({ value: A[i][i], index: i });
    pairs.sort(function (a, b) { return a.value - b.value; });
    var values = pairs.map(function (x) { return x.value; });
    var vectors = pairs.map(function (x) {
      var col = [];
      for (var r = 0; r < n; r++) col.push(V[r][x.index]);
      return col;
    });
    return { values: values, vectors: vectors, sweeps: sweeps };
  }

  // ---------------------------------------------------------------- Householder QR 最小二乘
  // rows: m×n（n 很小），rhs: m。返回 {ok, x, rank, diagonal, condition}
  function leastSquaresQR(rows, rhs, n) {
    var m = rows.length;
    if (!m) return { ok: false, rank: 0, diagonal: [], condition: Infinity };
    var A = rows.map(function (r) { return r.slice(); });
    var b = rhs.slice();
    for (var k = 0; k < n; k++) {
      var norm = 0;
      for (var i = k; i < m; i++) norm += A[i][k] * A[i][k];
      norm = Math.sqrt(norm);
      if (norm < 1e-300) continue;
      var alpha = A[k][k] > 0 ? -norm : norm;
      var v = new Array(m);
      for (i = 0; i < m; i++) v[i] = 0;
      v[k] = A[k][k] - alpha;
      for (i = k + 1; i < m; i++) v[i] = A[i][k];
      var vnorm2 = 0;
      for (i = k; i < m; i++) vnorm2 += v[i] * v[i];
      if (vnorm2 < 1e-300) continue;
      for (var j = k; j < n; j++) {
        var s = 0;
        for (i = k; i < m; i++) s += v[i] * A[i][j];
        var f = 2 * s / vnorm2;
        for (i = k; i < m; i++) A[i][j] -= f * v[i];
      }
      var sb = 0;
      for (i = k; i < m; i++) sb += v[i] * b[i];
      var fb = 2 * sb / vnorm2;
      for (i = k; i < m; i++) b[i] -= fb * v[i];
    }
    var diagonal = [];
    for (k = 0; k < n; k++) diagonal.push(Math.abs(A[k][k]));
    var maxD = Math.max.apply(null, diagonal);
    var minD = Math.min.apply(null, diagonal);
    var tol = Math.max(maxD * 1e-10, 1e-14);
    var rank = 0;
    for (k = 0; k < n; k++) if (diagonal[k] > tol) rank++;
    if (rank < n) {
      return { ok: false, rank: rank, diagonal: diagonal, condition: Infinity };
    }
    var x = new Array(n);
    for (k = n - 1; k >= 0; k--) {
      var acc = b[k];
      for (j = k + 1; j < n; j++) acc -= A[k][j] * x[j];
      x[k] = acc / A[k][k];
    }
    return {
      ok: true, x: x, rank: rank, diagonal: diagonal,
      condition: minD > 0 ? maxD / minD : Infinity
    };
  }

  // ---------------------------------------------------------------- 相对运动构造
  // Eye-in-Hand：A = inv(G_j)·G_i，B = C_j·inv(C_i)，满足 A·X = X·B
  function relativeEyeInHand(Gi, Gj, Ci, Cj) {
    return {
      A: mat4Mul(rigidInverse(Gj), Gi),
      B: mat4Mul(Cj, rigidInverse(Ci))
    };
  }

  // Eye-to-Hand：A = G_j·inv(G_i)，B = C_j·inv(C_i)，满足 A·X = X·B
  function relativeEyeToHand(Gi, Gj, Ci, Cj) {
    return {
      A: mat4Mul(Gj, rigidInverse(Gi)),
      B: mat4Mul(Cj, rigidInverse(Ci))
    };
  }

  function buildRelativePairs(mode, G, C) {
    var out = [];
    for (var i = 0; i < G.length; i++) {
      for (var j = i + 1; j < G.length; j++) {
        var pair = mode === 'eye-to-hand'
          ? relativeEyeToHand(G[i], G[j], C[i], C[j])
          : relativeEyeInHand(G[i], G[j], C[i], C[j]);
        pair.i = i;
        pair.j = j;
        out.push(pair);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- AX = XB 求解
  var MIN_ROT_RAD = 1e-4;            // 1e-4 rad ≈ 0.0057°，低于此视为无旋转
  var SMALL_ROT_RAD = 2 * DEG;       // 2°，低于此视为旋转幅度过小（病态）
  var COAXIAL_AXIS_DEG = 0.05;       // 轴协方差最弱方向偏离小于 0.05° 视为共轴（几何不可观测）
  var NEAR_COAXIAL_DEG = 3;          // 3° 以内视为近似共轴（病态）
  var FIT_MARGINAL = 0.05;           // 旋转相对拟合残差 > 5% 运动幅度 → 拟合勉强
  var FIT_INCONSISTENT = 0.08;       // 旋转相对残差 > 8% → 数据不一致（拒绝完整标定）
  var FIT_TRANS_MARGINAL = 0.10;     // 平移残差受力臂放大，阈值放到平移尺度的 10%
  var FIT_TRANS_INCONSISTENT = 0.25; // 平移相对残差 > 25% → 数据不一致

  function quatSignFlip(q) { return [-q[0], -q[1], -q[2], -q[3]]; }

  // 由 q_A·q_X = q_X·q_B 构造 4 行线性方程（未知量 q_X = [x, u]）
  // 标量行： (a-b)x + (β-α)·u = 0
  // 向量行： (α-β)x + [(a-b)I + skew(α+β)]u = 0
  function quatBlockRows(qa, qb) {
    var a0 = qa[0], av = [qa[1], qa[2], qa[3]];
    var b0 = qb[0], bv = [qb[1], qb[2], qb[3]];
    var diff = a0 - b0;
    var rows = [[diff, bv[0] - av[0], bv[1] - av[1], bv[2] - av[2]]];
    var mv = [av[0] - bv[0], av[1] - bv[1], av[2] - bv[2]];
    var sum = [av[0] + bv[0], av[1] + bv[1], av[2] + bv[2]];
    var skew = [
      [0, -sum[2], sum[1]],
      [sum[2], 0, -sum[0]],
      [-sum[1], sum[0], 0]
    ];
    for (var r = 0; r < 3; r++) {
      rows.push([
        mv[r],
        diff * (r === 0 ? 1 : 0) + skew[r][0],
        diff * (r === 1 ? 1 : 0) + skew[r][1],
        diff * (r === 2 ? 1 : 0) + skew[r][2]
      ]);
    }
    return rows;
  }

  function blockResidual(block, q) {
    var acc = 0;
    for (var i = 0; i < block.length; i++) {
      var v = 0;
      for (var j = 0; j < 4; j++) v += block[i][j] * q[j];
      acc += v * v;
    }
    return Math.sqrt(acc);
  }

  function assembleQuaternionSystem(pairsData) {
    var rows = [];
    for (var i = 0; i < pairsData.length; i++) {
      var p = pairsData[i];
      var block = quatBlockRows(p.qa, p.sign > 0 ? p.qb : quatSignFlip(p.qb));
      for (var k = 0; k < block.length; k++) rows.push(block[k]);
    }
    var MtM = zeros(4, 4);
    for (i = 0; i < rows.length; i++) {
      for (var a = 0; a < 4; a++) {
        for (var b = 0; b < 4; b++) MtM[a][b] += rows[i][a] * rows[i][b];
      }
    }
    var eig = jacobiEigenSym(MtM, 4);
    return { rows: rows, eig: eig, qx: quatCanonical(eig.vectors[0]) };
  }

  // 旋转轴"指向离散度"：只使用机器人侧相对旋转 A（在本轮噪声模型下 A 精确），
  // 因此这是运动几何的量度，不会被相机噪声抬起的数值秩掩盖。
  // 用轴向量的平均合成长度 R = Σ w |n_i · n_mean| / Σ w，得到跨度角 acos(R)：
  //   - 全部共轴 → R≈1 → 跨度 0；
  //   - 三维充分分散 → R 很小 → 跨度接近 90°。
  // 注意：只有 2 组相对运动时，轴协方差矩阵必然秩 ≤ 2，"最小特征值"没有意义，
  // 因此这里刻意不使用特征值分解的 λ_min。
  function axisCovariance(axesIn, weightsIn) {
    if (!axesIn.length) return { spreadDeg: 0, resultant: 1, meanAxis: [0, 0, 1] };
    var S = zeros(3, 3);
    var wSum = 0;
    for (var i = 0; i < axesIn.length; i++) {
      var n = axesIn[i], w = weightsIn[i];
      wSum += w;
      for (var a = 0; a < 3; a++) {
        for (var b = 0; b < 3; b++) S[a][b] += w * n[a] * n[b];
      }
    }
    if (wSum <= 0) return { spreadDeg: 0, resultant: 1, meanAxis: [0, 0, 1] };
    var eig = jacobiEigenSym(S, 3);
    var meanAxis = vecNormalize(eig.vectors[2]) || [0, 0, 1];
    var acc = 0;
    for (i = 0; i < axesIn.length; i++) {
      acc += weightsIn[i] * Math.abs(vecDot(axesIn[i], meanAxis));
    }
    var resultant = Math.max(0, Math.min(1, acc / wSum));
    var spreadDeg = Math.acos(resultant) * RAD2DEG;
    return { spreadDeg: spreadDeg, resultant: resultant, meanAxis: meanAxis };
  }
  // 教学用经验阈值（非物理极限）：条件数超过阈值时返回结果但必须带病态警告
  var ROT_COND_LIMIT = 30;           // 旋转信息条件数上限（σ4/σ2）
  var TRANS_COND_LIMIT = 50;         // 平移最小二乘条件数上限

  /**
   * 求解 A·X = X·B（旋转四元数线性方程 + 平移最小二乘）
   * pairs: [{A,B}]；opts: {poseCount}
   * 返回 {ok, X, level, reasons, observability, rotation, translation}
   */
  function solveAXXB(pairs, opts) {
    var o = opts || {};
    var poseCount = o.poseCount === undefined ? (pairs.length ? pairs.length + 1 : 0) : o.poseCount;
    if (!Array.isArray(pairs) || pairs.length === 0) {
      return {
        ok: false, code: 'insufficient-samples', level: 'unobservable',
        message: '相对运动不足：至少需要 2 组非共轴相对运动（≥3 个位姿）。',
        reasons: ['样本数量不足，无法构造 A·X = X·B 方程。'], observability: null
      };
    }
    for (var idx = 0; idx < pairs.length; idx++) {
      var va = validateRigid(pairs[idx].A, 1e-6);
      if (!va.ok) {
        return { ok: false, code: 'invalid-transform', level: 'unobservable',
          message: '第 ' + (idx + 1) + ' 组相对运动 A 非法：' + va.message,
          reasons: ['输入含非法刚体变换。'], observability: null };
      }
      var vb = validateRigid(pairs[idx].B, 1e-6);
      if (!vb.ok) {
        return { ok: false, code: 'invalid-transform', level: 'unobservable',
          message: '第 ' + (idx + 1) + ' 组相对运动 B 非法：' + vb.message,
          reasons: ['输入含非法刚体变换。'], observability: null };
      }
    }

    // ---- 旋转：q_A * q_X = q_X * q_B 的 4 维齐次线性方程
    // 关键：q 与 -q 表示同一个 SO(3) 旋转，而 q_A q_X = q_X q_B 只在 A、B 的符号"相容"时成立。
    //   - 由 A = X B X⁻¹ 可知共轭保持标量部分，故 w_A = w_B（精确成立；仅有观测噪声时近似成立）。
    //     因此对非 180° 相对运动统一取 w ≥ 0，两侧必然同号翻转或同号不翻转，符号自动相容。
    //   - |w| ≈ 0（相对旋转接近/等于 180°）时标量符号无法判定，改用"以当前解评估两符号残差、
    //     逐对选择"的迭代解析；若仍无法取得低残差解，返回带诊断的结果而不是伪成功。
    var W_TOL = 1e-7;                 // 标量部分低于此值视为 180° 符号歧义
    var pairsData = [];
    var angles = [];
    var axes = [];
    for (idx = 0; idx < pairs.length; idx++) {
      var ra = rigidFromMat4(pairs[idx].A);
      var rb = rigidFromMat4(pairs[idx].B);
      var qa = quatFromMat(ra.R);
      var qb = quatFromMat(rb.R);
      if (!qa || !qb) continue;
      var aa = matToAxisAngle(ra.R);
      if (aa && aa.angle > 1e-9) { angles.push(aa.angle); axes.push(aa.axis); }
      var ambiguous = Math.abs(qa[0]) <= W_TOL || Math.abs(qb[0]) <= W_TOL;
      if (!ambiguous) {
        // w_A = w_B，统一非负即同时翻转或同时不翻转，不会破坏 A、B 的符号相容性
        if (qa[0] < 0) qa = quatSignFlip(qa);
        if (qb[0] < 0) qb = quatSignFlip(qb);
      }
      pairsData.push({ qa: qa, qb: qb, sign: 1, ambiguous: ambiguous });
    }
    if (!pairsData.length) {
      return { ok: false, code: 'insufficient-samples', level: 'unobservable',
        message: '无法构造旋转方程。', reasons: ['相对运动为空。'], observability: null };
    }

    var ambiguousPairs = 0;
    for (idx = 0; idx < pairsData.length; idx++) if (pairsData[idx].ambiguous) ambiguousPairs++;

    var system = assembleQuaternionSystem(pairsData);
    var qx = system.qx;
    var signIterations = 0;
    if (ambiguousPairs > 0) {
      // 以当前解为参照，逐对选择让 4 维方程残差更小的 q_B 符号（确定性、最多 3 轮）
      for (var sigIter = 0; sigIter < 3; sigIter++) {
        var changed = false;
        for (idx = 0; idx < pairsData.length; idx++) {
          var pd = pairsData[idx];
          if (!pd.ambiguous) continue;
          var rPlus = blockResidual(quatBlockRows(pd.qa, pd.qb), qx);
          var rMinus = blockResidual(quatBlockRows(pd.qa, quatSignFlip(pd.qb)), qx);
          var bestSign = rPlus <= rMinus ? 1 : -1;
          if (bestSign !== pd.sign) { pd.sign = bestSign; changed = true; }
        }
        if (!changed) break;
        system = assembleQuaternionSystem(pairsData);
        qx = system.qx;
        signIterations++;
      }
    }

    var eig = system.eig;
    var lambda = eig.values;
    var sigma = lambda.map(function (v) { return Math.sqrt(Math.max(v, 0)); });
    // 设计中必然存在 1 维目标零空间（X 的旋转确定到一个单位四元数 ±q），
    // 因此"秩亏"判定只能看第 2 小的奇异值是否也塌缩到数值零，而不是把正常零空间当退化。
    var sigmaMax = sigma[3];
    var rankTol = Math.max(sigmaMax * 1e-3, 1e-12);
    var numericalNullDim = 0;
    for (var li = 0; li < 4; li++) if (sigma[li] <= rankTol) numericalNullDim++;
    var extraNull = numericalNullDim > 1 ? 1 : 0;
    var nullDim = 1 + extraNull;

    var reasons = [];
    var level = 'solved';
    var maxAngle = angles.length ? Math.max.apply(null, angles) : 0;
    var totalAngle = angles.reduce(function (s, v) { return s + v; }, 0);
    // 轴向离散度：以旋转角加权的平均轴为参考，报告加权平均偏离与最大偏离（轴 ±n 等价）
    var axisSpread = 0;
    var axisMaxDev = 0;
    var sumAxis = [0, 0, 0];
    for (var i1 = 0; i1 < axes.length; i1++) sumAxis = vecAdd(sumAxis, vecScale(axes[i1], angles[i1]));
    var meanAxis = vecNormalize(sumAxis);
    if (meanAxis) {
      var wSum = 0;
      for (i1 = 0; i1 < axes.length; i1++) {
        var dot = Math.max(-1, Math.min(1, Math.abs(vecDot(axes[i1], meanAxis))));
        var dev = Math.acos(dot) * RAD2DEG;
        axisSpread += dev * angles[i1];
        wSum += angles[i1];
        if (dev > axisMaxDev) axisMaxDev = dev;
      }
      axisSpread = wSum > 0 ? axisSpread / wSum : 0;
    }
    var axisCov = axisCovariance(axes, angles.length ? angles : []);

    if (poseCount < 3) {
      return { ok: false, code: 'insufficient-samples', level: 'unobservable',
        message: '位姿数量不足：至少 3 个位姿才能构造 2 组非共轴相对运动。',
        reasons: ['样本数量不足（' + poseCount + ' < 3）。'],
        observability: { nullDim: nullDim, expectedNullDim: 1, sigma: sigma, maxAngleDeg: maxAngle * RAD2DEG } };
    }
    if (maxAngle < MIN_ROT_RAD) {
      return { ok: false, code: 'no-rotation', level: 'unobservable',
        message: '机器人无有效旋转（最大相对旋转 ' + (maxAngle * RAD2DEG).toExponential(2) + '°），旋转与平移均不可观测。',
        reasons: ['纯平移运动：R_A = I，旋转方程秩为 0，平移方程 (R_A - I) 亦为 0。'],
        observability: { nullDim: nullDim, expectedNullDim: 1, sigma: sigma, maxAngleDeg: maxAngle * RAD2DEG } };
    }
    if (extraNull || axisCov.spreadDeg < COAXIAL_AXIS_DEG) {
      return { ok: false, code: 'rotation-not-unique', level: 'unobservable',
        message: '旋转不可唯一确定：' + (extraNull
          ? '除设计中必需的 1 维零空间外还存在额外秩亏（数值零空间维度 ' + numericalNullDim + '）'
          : '相对旋转的轴向几何跨度为 ' + axisCov.spreadDeg.toFixed(4) + '°（近共轴）') + '。',
        reasons: [extraNull
          ? '额外秩亏：零空间维度 ' + numericalNullDim + ' > 1（设计中应为 1）。'
          : '运动几何不可观测：轴协方差最弱方向仅 ' + axisCov.spreadDeg.toFixed(4) + '°。',
          axisMaxDev < NEAR_COAXIAL_DEG
            ? '全部相对旋转近似共轴（最大轴偏离 ' + axisMaxDev.toFixed(3) + '°）。'
            : '运动方向不足以约束三维旋转。'],
        observability: { nullDim: nullDim, expectedNullDim: 1, extraNull: extraNull,
          numericalNullDim: numericalNullDim, sigma: sigma,
          maxAngleDeg: maxAngle * RAD2DEG, axisSpreadDeg: axisSpread, axisMaxDeviationDeg: axisMaxDev,
          axisCovarianceSpreadDeg: axisCov.spreadDeg, axisDirectionResultant: axisCov.resultant } };
    }

    var qx = quatCanonical(eig.vectors[0]);
    var RX = quatToMat(qx);
    var proj = projectToSO3(RX);
    if (!proj.ok) {
      return { ok: false, code: proj.code, level: 'unobservable',
        message: '旋转求解结果不合法：' + proj.message, reasons: [proj.message], observability: null };
    }
    RX = proj.R;
    var rotCorrection = proj.correction;

    // ---- 平移：(R_A - I)·t_X = R_X·t_B - t_A
    var trows = [];
    var trhs = [];
    for (idx = 0; idx < pairs.length; idx++) {
      var pa = rigidFromMat4(pairs[idx].A);
      var pb = rigidFromMat4(pairs[idx].B);
      var RA = pa.R;
      var row = [
        [RA[0][0] - 1, RA[0][1], RA[0][2]],
        [RA[1][0], RA[1][1] - 1, RA[1][2]],
        [RA[2][0], RA[2][1], RA[2][2] - 1]
      ];
      var rhsVec = vecSub(mat3MulVec(RX, pb.t), pa.t);
      for (var rr = 0; rr < 3; rr++) {
        trows.push(row[rr].slice());
        trhs.push(rhsVec[rr]);
      }
    }
    var ls = leastSquaresQR(trows, trhs, 3);
    var transSing = ls.diagonal.slice().sort(function (a, b) { return a - b; });
    if (!ls.ok) {
      return { ok: false, code: 'translation-not-unique', level: 'unobservable',
        message: '平移不可唯一确定：平移方程秩为 ' + ls.rank + '（应为 3），通常由纯旋转共轴或运动不足引起。',
        reasons: ['平移系统秩亏（秩 ' + ls.rank + ' / 3）。'],
        observability: { nullDim: nullDim, expectedNullDim: 1, extraNull: extraNull, sigma: sigma,
          maxAngleDeg: maxAngle * RAD2DEG, axisSpreadDeg: axisSpread,
          translation: { rank: ls.rank, singular: transSing, condition: Infinity } } };
    }
    var tX = ls.x;

    var rotCond = sigma[3] > 0 && sigma[1] > 0 ? sigma[3] / sigma[1] : Infinity;
    var transCond = ls.condition;

    // ---- 拟合一致性：与运动幅度/平移尺度做相对比较，避免用固定绝对残差门槛误杀带噪声数据
    var rotFit = [];
    var transFit = [];
    var transScaleAcc = 0;
    var transScaleCount = 0;
    for (idx = 0; idx < pairs.length; idx++) {
      var pa2 = rigidFromMat4(pairs[idx].A);
      var pb2 = rigidFromMat4(pairs[idx].B);
      rotFit.push(so3Angle(mat3Mul(pa2.R, RX), mat3Mul(RX, pb2.R)));
      var lt = vecAdd(mat3MulVec(pa2.R, tX), pa2.t);
      var rt = vecAdd(mat3MulVec(RX, pb2.t), tX);
      transFit.push(vecNorm(vecSub(lt, rt)));
      transScaleAcc += vecNorm(pa2.t) + vecNorm(pb2.t);
      transScaleCount += 2;
    }
    var rotFitAcc = 0, transFitAcc = 0;
    for (idx = 0; idx < rotFit.length; idx++) {
      rotFitAcc += rotFit[idx] * rotFit[idx];
      transFitAcc += transFit[idx] * transFit[idx];
    }
    var rotFitRms = rotFit.length ? Math.sqrt(rotFitAcc / rotFit.length) : 0;
    var transFitRms = transFit.length ? Math.sqrt(transFitAcc / transFit.length) : 0;
    var transScale = Math.max(transScaleCount ? transScaleAcc / transScaleCount : 0, 1);
    var relRotFit = rotFitRms / Math.max(maxAngle, 1e-12);
    var relTransFit = transFitRms / transScale;
    var fitVerdict = 'consistent';
    if (relRotFit > FIT_INCONSISTENT || relTransFit > FIT_TRANS_INCONSISTENT) fitVerdict = 'inconsistent';
    else if (relRotFit > FIT_MARGINAL || relTransFit > FIT_TRANS_MARGINAL) fitVerdict = 'marginal';

    // 逐对离群诊断：刚体关系应让绝大多数相对运动残差处于同一量级；
    // 个别对残差高出中位数一个量级以上，说明存在错误对应/非刚性观测（本轮无 RANSAC，只做诊断）。
    var rotSorted = rotFit.slice().sort(function (a, b) { return a - b; });
    var rotMedian = rotSorted.length ? rotSorted[Math.floor(rotSorted.length / 2)] : 0;
    var outlierFloor = Math.max(rotMedian * 10, 1e-9);
    var outlierCount = 0;
    for (idx = 0; idx < rotFit.length; idx++) if (rotFit[idx] > outlierFloor) outlierCount++;
    var outlierFraction = rotFit.length ? outlierCount / rotFit.length : 0;
    if (fitVerdict !== 'inconsistent' && outlierFraction > 0.2) fitVerdict = 'inconsistent';

    var quality = {
      rotationRmsDeg: rotFitRms * RAD2DEG,
      translationRmsMm: transFitRms,
      relativeRotationFit: relRotFit,
      relativeTranslationFit: relTransFit,
      outlierPairs: outlierCount,
      outlierFraction: outlierFraction,
      verdict: fitVerdict
    };

    if (fitVerdict === 'inconsistent') {
      var incCode = outlierFraction > 0.2 ? 'outlier-observations'
        : (ambiguousPairs > 0 ? 'rotation-sign-ambiguous' : 'inconsistent-data');
      var incReasons = ['AX=XB 拟合残差与运动幅度不相称：旋转 ' + (relRotFit * 100).toFixed(2) +
        '% / 平移 ' + (relTransFit * 100).toFixed(2) + '%（阈值 旋转 ' + (FIT_INCONSISTENT * 100) +
        '% / 平移 ' + (FIT_TRANS_INCONSISTENT * 100) + '%）。'];
      if (outlierCount > 0) {
        incReasons.push('离群相对运动 ' + outlierCount + ' / ' + rotFit.length + ' 组（占 ' +
          (outlierFraction * 100).toFixed(1) + '%），呈非刚性关系。');
      }
      if (ambiguousPairs > 0) {
        incReasons.push('存在 ' + ambiguousPairs + ' 组接近 180° 的相对运动，四元数符号无法由几何唯一确定。');
      } else if (outlierCount === 0) {
        incReasons.push('观测之间不存在一致的刚体关系（对应关系错误或数据非刚性）。');
      }
      var incPrefix = incCode === 'rotation-sign-ambiguous'
        ? '180° 旋转符号歧义，拒绝输出完整标定：'
        : '数据不一致，拒绝输出完整标定：';
      return {
        ok: false, code: incCode, level: 'unobservable',
        message: incPrefix + incReasons[0],
        reasons: incReasons,
        X: null,
        quality: quality,
        observability: {
          poseCount: poseCount, pairCount: pairs.length, effectiveMotions: angles.length,
          nullDim: nullDim, expectedNullDim: 1, extraNull: extraNull, numericalNullDim: numericalNullDim,
          sigma: sigma, rotationCondition: rotCond, translationCondition: transCond, translationRank: ls.rank,
          maxAngleDeg: maxAngle * RAD2DEG, totalAngleDeg: totalAngle * RAD2DEG,
          axisSpreadDeg: axisSpread, axisMaxDeviationDeg: axisMaxDev,
          axisCovarianceSpreadDeg: axisCov.spreadDeg, axisDirectionResultant: axisCov.resultant,
          ambiguousPairs: ambiguousPairs, signIterations: signIterations
        }
      };
    }

    if (fitVerdict === 'marginal') {
      level = 'ill-conditioned';
      reasons.push('拟合一致性偏弱：相对旋转残差 ' + (relRotFit * 100).toFixed(2) +
        '%、相对平移残差 ' + (relTransFit * 100).toFixed(2) + '%（阈值 旋转 ' + (FIT_MARGINAL * 100) +
        '% / 平移 ' + (FIT_TRANS_MARGINAL * 100) + '%）。');
    }
    if (outlierCount > 0) {
      level = 'ill-conditioned';
      reasons.push('检测到 ' + outlierCount + ' / ' + rotFit.length + ' 组离群相对运动（残差高于中位数 10 倍以上），' +
        '可能存在错误对应；本轮未实现 RANSAC 等鲁棒估计。');
    }
    if (ambiguousPairs > 0 && fitVerdict !== 'consistent') {
      // 符号由残差选择且拟合不够精确时才降级；精确拟合说明符号已被数据唯一确定
      level = 'ill-conditioned';
      reasons.push('存在 ' + ambiguousPairs + ' 组接近 180° 的相对运动：四元数符号由残差选择确定（迭代 ' +
        signIterations + ' 次），结果对该边界敏感。');
    }
    if (maxAngle < SMALL_ROT_RAD) {
      level = 'ill-conditioned';
      reasons.push('旋转幅度过小（最大相对旋转 ' + (maxAngle * RAD2DEG).toFixed(3) + '° < 2°），标定结果对噪声敏感。');
    }
    if (axisCov.spreadDeg < NEAR_COAXIAL_DEG) {
      level = 'ill-conditioned';
      reasons.push('相对旋转近似共轴（轴向几何跨度仅 ' + axisCov.spreadDeg.toFixed(3) + '° < 3°），旋转在绕轴方向约束薄弱。');
    }
    if (rotCond > ROT_COND_LIMIT) {
      level = 'ill-conditioned';
      reasons.push('旋转信息条件数 ' + rotCond.toExponential(2) + ' 超过阈值 ' + ROT_COND_LIMIT + '。');
    }
    if (transCond > TRANS_COND_LIMIT) {
      level = 'ill-conditioned';
      reasons.push('平移系统条件数 ' + transCond.toExponential(2) + ' 超过阈值 ' + TRANS_COND_LIMIT + '。');
    }

    var X = mat4FromRigid(RX, tX);
    var vx = validateRigid(X, 1e-6);
    if (!vx.ok) {
      return { ok: false, code: 'invalid-result', level: 'unobservable',
        message: '求解结果不是合法刚体变换：' + vx.message,
        reasons: [vx.message], observability: null };
    }

    return {
      ok: true,
      level: level,
      code: level,
      message: level === 'solved'
        ? '标定求解完成。'
        : '标定求解完成但存在病态警告：' + reasons.join(' '),
      reasons: reasons,
      X: X,
      quality: quality,
      rotation: {
        R: RX, quaternion: qx, correction: rotCorrection, condition: rotCond, sigma: sigma,
        ambiguousPairs: ambiguousPairs, signIterations: signIterations
      },
      translation: { t: tX, condition: transCond, singular: transSing, rank: ls.rank },
      observability: {
        poseCount: poseCount,
        pairCount: pairs.length,
        effectiveMotions: angles.length,
        nullDim: nullDim,
        expectedNullDim: 1,
        extraNull: extraNull,
        numericalNullDim: numericalNullDim,
        sigma: sigma,
        rotationCondition: rotCond,
        translationCondition: transCond,
        translationRank: ls.rank,
        maxAngleDeg: maxAngle * RAD2DEG,
        totalAngleDeg: totalAngle * RAD2DEG,
        axisSpreadDeg: axisSpread,
        axisMaxDeviationDeg: axisMaxDev,
        axisCovarianceSpreadDeg: axisCov.spreadDeg,
        axisDirectionResultant: axisCov.resultant,
        ambiguousPairs: ambiguousPairs,
        signIterations: signIterations,
        thresholds: {
          minRotationDeg: MIN_ROT_RAD * RAD2DEG,
          smallRotationDeg: SMALL_ROT_RAD * RAD2DEG,
          coaxialAxisDeg: COAXIAL_AXIS_DEG,
          nearCoaxialDeg: NEAR_COAXIAL_DEG,
          rotationConditionLimit: ROT_COND_LIMIT,
          translationConditionLimit: TRANS_COND_LIMIT,
          fitMarginal: FIT_MARGINAL,
          fitInconsistent: FIT_INCONSISTENT
        }
      }
    };
  }

  // 使用位姿列表直接求解（求解器只看到 G 与 C，不接触任何真值）
  function solveFromPoses(mode, G, C) {
    if (!Array.isArray(G) || !Array.isArray(C) || G.length !== C.length) {
      return { ok: false, code: 'invalid-dataset', level: 'unobservable',
        message: '位姿与观测数量不匹配。', reasons: ['数据维度不一致。'], observability: null };
    }
    if (G.length < 3) {
      return { ok: false, code: 'insufficient-samples', level: 'unobservable',
        message: '位姿数量不足：至少需要 3 个位姿。',
        reasons: ['样本数量不足（' + G.length + ' < 3）。'], observability: null };
    }
    for (var i = 0; i < G.length; i++) {
      var vg = validateRigid(G[i], 1e-6);
      if (!vg.ok) {
        return { ok: false, code: 'invalid-transform', level: 'unobservable',
          message: '第 ' + (i + 1) + ' 个机器人位姿非法：' + vg.message,
          reasons: ['输入含非法刚体变换。'], observability: null };
      }
      var vc = validateRigid(C[i], 1e-6);
      if (!vc.ok) {
        return { ok: false, code: 'invalid-transform', level: 'unobservable',
          message: '第 ' + (i + 1) + ' 个相机观测非法：' + vc.message,
          reasons: ['输入含非法刚体变换。'], observability: null };
      }
    }
    var pairs = buildRelativePairs(mode, G, C);
    return solveAXXB(pairs, { poseCount: G.length });
  }

  // ---------------------------------------------------------------- SE(3) 平均
  function meanSE3(list) {
    if (!Array.isArray(list) || !list.length) return null;
    var M = zeros(4, 4);
    var tSum = [0, 0, 0];
    for (var i = 0; i < list.length; i++) {
      var r = rigidFromMat4(list[i]);
      var q = quatFromMat(r.R);
      if (!q) return null;
      for (var a = 0; a < 4; a++) {
        for (var b = 0; b < 4; b++) M[a][b] += q[a] * q[b];
      }
      tSum = vecAdd(tSum, r.t);
    }
    var eig = jacobiEigenSym(M, 4);
    var qm = quatCanonical(eig.vectors[3]);
    var mean = vecScale(tSum, 1 / list.length);
    return mat4FromRigid(quatToMat(qm), mean);
  }

  // ---------------------------------------------------------------- 随机数（确定性）
  function makeRng(seed) {
    var s = (seed >>> 0) || 0x9E3779B9;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussianPair(rng) {
    var u1 = Math.max(rng(), 1e-12);
    var u2 = rng();
    var r = Math.sqrt(-2 * Math.log(u1));
    return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)];
  }

  // 球面均匀分布：用黄金角螺旋保证确定性与覆盖性
  function spiralUnit(i, count, jitter) {
    var k = i + 0.5;
    var z = 1 - 2 * k / count;
    var rad = Math.sqrt(Math.max(0, 1 - z * z));
    var phi = i * 2.399963229728653 + (jitter || 0);
    return [rad * Math.cos(phi), rad * Math.sin(phi), z];
  }

  // ---------------------------------------------------------------- 合成数据生成
  var TRUTH = {
    eyeInHand: {
      X: mat4FromRigid(axisAngleToMat([0.5, 0.35, 0.79], 12 * DEG), [8, -5, 62]),
      fixed: mat4FromRigid(axisAngleToMat([0.2, 0.3, 0.93], 10 * DEG), [320, 60, 140])
    },
    eyeToHand: {
      X: mat4FromRigid(axisAngleToMat([-0.3, 0.62, 0.72], 25 * DEG), [900, -200, 600]),
      fixed: mat4FromRigid(axisAngleToMat([0.1, -0.9, 0.42], -8 * DEG), [12, -6, 46])
    }
  };

  function truthFor(mode) {
    var t = mode === 'eye-to-hand' ? TRUTH.eyeToHand : TRUTH.eyeInHand;
    return { X: cloneMat(t.X), fixed: cloneMat(t.fixed) };
  }

  function generatePoses(count, cfg, rng, phaseOffset) {
    var list = [];
    var range = cfg.rotationRangeDeg * DEG;
    for (var i = 0; i < count; i++) {
      var axis;
      if (cfg.motionMode === 'single-axis') {
        axis = [0, 0, 1];
      } else if (cfg.motionMode === 'near-coaxial') {
        var wobble = 0.35 * DEG;
        axis = vecNormalize([Math.sin(wobble) * Math.cos(i * 1.7), Math.sin(wobble) * Math.sin(i * 1.7), 1]);
      } else if (cfg.motionMode === 'pure-translation') {
        axis = [0, 0, 1];
      } else {
        axis = spiralUnit(i + phaseOffset, count + 1, 0.31 * phaseOffset);
      }
      var angle;
      if (cfg.motionMode === 'pure-translation') {
        angle = 0;
      } else if (cfg.motionMode === 'tiny-rotation') {
        angle = (0.05 + 0.15 * ((i * 0.37) % 1)) * DEG;
      } else {
        // 位姿角度在 [0.45, 1.0] × 用户角度范围内循环，保证首尾都远离 0°
        var frac = 0.45 + 0.55 * (((i * 0.6180339887) % 1));
        angle = range * frac;
      }
      var R = axisAngleToMat(axis, angle);
      var dir = spiralUnit(i + phaseOffset, count + 1, 1.13);
      var radius = cfg.workspaceMm * (0.35 + 0.5 * ((i * 0.4142135624) % 1));
      var t = [dir[0] * radius, dir[1] * radius, 200 + dir[2] * radius];
      list.push(mat4FromRigid(R, t));
    }
    return list;
  }

  // 相机观测噪声：右乘复合扰动 N = [Rot(轴角), Δt]，C_noisy = C · N。
  //   - 旋转部分：随机轴 + 高斯角度，严格落在 SO(3) 上（不是对矩阵元素逐个加噪）；
  //   - 平移部分：三个**独立同分布**高斯分量，σ 即每轴标准差（x/y/z 口径一致）；
  //   - 说明：平移直接加性叠加，**没有**实现 exp(ξ^) 的旋转-平移耦合项，
  //     因此这里不是严格意义上的 SE(3) 指数映射，只是"右乘旋转 + 加性平移"的合成扰动。
  function perturbSE3(T, sigmaRotRad, sigmaTransMm, rng) {
    if (sigmaRotRad <= 0 && sigmaTransMm <= 0) return cloneMat(T);
    var axis = vecNormalize([rng() - 0.5, rng() - 0.5, rng() - 0.5]);
    if (!axis) axis = [0, 0, 1];
    var g = gaussianPair(rng);
    var dR = axisAngleToMat(axis, g[0] * sigmaRotRad);
    var gxy = gaussianPair(rng);
    var gz = gaussianPair(rng);
    var dt = [gxy[0] * sigmaTransMm, gxy[1] * sigmaTransMm, gz[0] * sigmaTransMm];
    var noise = mat4FromRigid(dR, dt);
    return mat4Mul(T, noise);
  }

  function generateDataset(cfg) {
    var truth = truthFor(cfg.mode);
    var rng = makeRng(cfg.seed);
    var trainG = generatePoses(cfg.poseCount, cfg, rng, 0);
    var valCount = cfg.validationCount || 0;
    var valG = valCount > 0 ? generatePoses(valCount, cfg, rng, 37) : [];
    var trainC = [];
    var trainClean = [];
    var valC = [];
    var valClean = [];
    var i;
    for (i = 0; i < trainG.length; i++) {
      var clean = cfg.mode === 'eye-to-hand'
        ? mat4Mul(rigidInverse(truth.X), mat4Mul(trainG[i], truth.fixed))
        : mat4Mul(rigidInverse(truth.X), mat4Mul(rigidInverse(trainG[i]), truth.fixed));
      trainClean.push(clean);
      trainC.push(perturbSE3(clean, cfg.rotationNoiseRad, cfg.translationNoiseMm, rng));
    }
    for (i = 0; i < valG.length; i++) {
      var vclean = cfg.mode === 'eye-to-hand'
        ? mat4Mul(rigidInverse(truth.X), mat4Mul(valG[i], truth.fixed))
        : mat4Mul(rigidInverse(truth.X), mat4Mul(rigidInverse(valG[i]), truth.fixed));
      valClean.push(vclean);
      valC.push(perturbSE3(vclean, cfg.rotationNoiseRad, cfg.translationNoiseMm, rng));
    }
    return {
      mode: cfg.mode,
      G: trainG, C: trainC, Cclean: trainClean,
      validationG: valG, validationC: valC, validationClean: valClean,
      truth: truth,
      noise: { rotationDeg: cfg.rotationNoiseDeg, translationMm: cfg.translationNoiseMm, target: 'camera-observation' }
    };
  }

  // ---------------------------------------------------------------- 误差指标
  // 样本标准差（n-1）；长度不足 2 时返回 0，避免出现负方差开方导致的 NaN
  function stdDev(values) {
    if (!values || values.length < 2) return 0;
    var m = 0, i;
    for (i = 0; i < values.length; i++) m += values[i];
    m /= values.length;
    var acc = 0;
    for (i = 0; i < values.length; i++) acc += (values[i] - m) * (values[i] - m);
    return Math.sqrt(acc / (values.length - 1));
  }

  function residualStats(values) {
    if (!values.length) return { count: 0, mean: 0, rms: 0, max: 0 };
    var sum = 0, sum2 = 0, max = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i];
      sum2 += values[i] * values[i];
      if (values[i] > max) max = values[i];
    }
    return {
      count: values.length,
      mean: sum / values.length,
      rms: Math.sqrt(sum2 / values.length),
      max: max
    };
  }

  // Eye-in-Hand：X = T_G_C；校验用 Z_i = G_i·X·C_i
  // Eye-to-Hand：X = T_B_C；校验用 Y_i = inv(G_i)·X·C_i
  function impliedFixed(mode, X, G, C) {
    return mode === 'eye-to-hand'
      ? mat4Mul(rigidInverse(G), mat4Mul(X, C))
      : mat4Mul(G, mat4Mul(X, C));
  }

  function orientationErrorDeg(Ra, Rb) { return so3Angle(Ra, Rb) * RAD2DEG; }
  function translationErrorMm(Ta, Tb) {
    return vecNorm(vecSub(rigidFromMat4(Ta).t, rigidFromMat4(Tb).t));
  }

  function evaluateResult(mode, Xest, dataset, extra) {
    var e = extra || {};
    var train = { G: dataset.G, C: dataset.C };
    var valG = dataset.validationG || [];
    var valC = dataset.validationC || [];

    // 方程残差（A·X 与 X·B，分别统计旋转与平移，不合并为无量纲误差）
    var pairs = buildRelativePairs(mode, train.G, train.C);
    var rotRes = [];
    var transRes = [];
    for (var i = 0; i < pairs.length; i++) {
      var A = pairs[i].A, B = pairs[i].B;
      var left = mat4Mul(A, Xest);
      var right = mat4Mul(Xest, B);
      var lr = rigidFromMat4(left), rr = rigidFromMat4(right);
      rotRes.push(so3Angle(lr.R, rr.R) * RAD2DEG);
      transRes.push(vecNorm(vecSub(lr.t, rr.t)));
    }

    // 固定变换估计：只用训练集
    var trainFixed = [];
    for (i = 0; i < train.G.length; i++) trainFixed.push(impliedFixed(mode, Xest, train.G[i], train.C[i]));
    var fixedEst = meanSE3(trainFixed);

    // 独立验证：只用训练集估计的固定变换与验证集观测
    var valRot = [];
    var valTrans = [];
    var valRotTruth = [];
    var valTransTruth = [];
    for (i = 0; i < valG.length; i++) {
      var impl = impliedFixed(mode, Xest, valG[i], valC[i]);
      valRot.push(orientationErrorDeg(rigidFromMat4(impl).R, rigidFromMat4(fixedEst).R));
      valTrans.push(translationErrorMm(impl, fixedEst));
      if (dataset.truth) {
        valRotTruth.push(orientationErrorDeg(rigidFromMat4(impl).R, rigidFromMat4(dataset.truth.fixed).R));
        valTransTruth.push(translationErrorMm(impl, dataset.truth.fixed));
      }
    }

    var truthErr = null;
    if (dataset.truth && !e.hideTruth) {
      truthErr = {
        rotationDeg: orientationErrorDeg(rigidFromMat4(Xest).R, rigidFromMat4(dataset.truth.X).R),
        translationMm: translationErrorMm(Xest, dataset.truth.X),
        available: true
      };
    }

    // 逐位姿残差：用相邻位姿构造的相对运动（更贴近"某一个位姿的贡献"）
    var poseRows = [];
    for (i = 1; i < train.G.length; i++) {
      var pj = mode === 'eye-to-hand'
        ? relativeEyeToHand(train.G[i - 1], train.G[i], train.C[i - 1], train.C[i])
        : relativeEyeInHand(train.G[i - 1], train.G[i], train.C[i - 1], train.C[i]);
      var lp = mat4Mul(pj.A, Xest);
      var rp = mat4Mul(Xest, pj.B);
      var lpr = rigidFromMat4(lp), rpr = rigidFromMat4(rp);
      var gp = rigidFromMat4(train.G[i]);
      var ap = matToAxisAngle(gp.R);
      poseRows.push({
        index: i,
        poseRotationDeg: ap ? ap.angle * RAD2DEG : 0,
        rotationDeg: so3Angle(lpr.R, rpr.R) * RAD2DEG,
        translationMm: vecNorm(vecSub(lpr.t, rpr.t)),
        kind: 'train'
      });
    }
    var valPoseRows = [];
    for (i = 0; i < valG.length; i++) {
      var implV = impliedFixed(mode, Xest, valG[i], valC[i]);
      var gv = rigidFromMat4(valG[i]);
      var av = matToAxisAngle(gv.R);
      valPoseRows.push({
        index: i,
        poseRotationDeg: av ? av.angle * RAD2DEG : 0,
        rotationDeg: orientationErrorDeg(rigidFromMat4(implV).R, rigidFromMat4(fixedEst).R),
        translationMm: translationErrorMm(implV, fixedEst),
        kind: 'validation'
      });
    }

    return {
      training: {
        poseCount: train.G.length,
        pairCount: pairs.length,
        rotationResidual: residualStats(rotRes),
        translationResidual: residualStats(transRes)
      },
      fixedEstimate: fixedEst,
      perPose: poseRows,
      perValidationPose: valPoseRows,
      validation: valG.length ? {
        poseCount: valG.length,
        rotation: residualStats(valRot),
        translation: residualStats(valTrans),
        rotationVsTruth: dataset.truth ? residualStats(valRotTruth) : null,
        translationVsTruth: dataset.truth ? residualStats(valTransTruth) : null
      } : null,
      truthError: truthErr,
      perSample: rotRes.map(function (v, idx) {
        return { index: idx, rotationDeg: v, translationMm: transRes[idx] };
      })
    };
  }

  // ---------------------------------------------------------------- 配置与场景
  var PARAM_SPECS = {
    mode: { type: 'enum', values: MODES },
    motionMode: { type: 'enum', values: MOTION_MODES },
    poseCount: { min: 3, max: 20, step: 1, integer: true, label: '标定位姿数量' },
    validationCount: { min: 0, max: 8, step: 1, integer: true, label: '独立验证位姿数量' },
    rotationNoiseDeg: { min: 0, max: 5, step: 0.1, label: '旋转观测噪声 σ' },
    translationNoiseMm: { min: 0, max: 5, step: 0.1, label: '平移观测噪声 σ' },
    rotationRangeDeg: { min: 1, max: 170, step: 1, label: '运动角度范围' },
    workspaceMm: { min: 20, max: 500, step: 10, label: '位姿空间分布半径' },
    seed: { min: 1, max: 999999999, step: 1, integer: true, label: '随机种子' }
  };

  var BASE_CONFIG = {
    mode: 'eye-in-hand',
    motionMode: 'multi-axis',
    poseCount: 10,
    validationCount: 4,
    rotationNoiseDeg: 0,
    translationNoiseMm: 0,
    rotationRangeDeg: 60,
    workspaceMm: 220,
    seed: 20261130
  };

  function validateConfig(input) {
    var cfg = Object.assign({}, BASE_CONFIG, input || {});
    var errors = [];
    if (MODES.indexOf(cfg.mode) === -1) errors.push('模式非法：只能是 ' + MODES.join(' / ') + '。');
    if (MOTION_MODES.indexOf(cfg.motionMode) === -1) {
      errors.push('运动模式非法：只能是 ' + MOTION_MODES.join(' / ') + '。');
    }
    var numeric = ['poseCount', 'validationCount', 'rotationNoiseDeg', 'translationNoiseMm',
      'rotationRangeDeg', 'workspaceMm', 'seed'];
    for (var i = 0; i < numeric.length; i++) {
      var key = numeric[i];
      var spec = PARAM_SPECS[key];
      var v = cfg[key];
      if (typeof v !== 'number' || !isFinite(v)) {
        errors.push(spec.label + '必须是有限数值。');
        continue;
      }
      if (spec.integer && Math.round(v) !== v) errors.push(spec.label + '必须是整数。');
      if (v < spec.min || v > spec.max) {
        errors.push(spec.label + '必须在 ' + spec.min + '–' + spec.max + ' 之间（当前 ' + v + '）。');
      }
    }
    if (errors.length) {
      return { ok: false, code: 'invalid-params', message: errors.join(' '), errors: errors };
    }
    var out = {};
    for (var k in cfg) if (Object.prototype.hasOwnProperty.call(cfg, k)) out[k] = cfg[k];
    out.poseCount = Math.round(out.poseCount);
    out.validationCount = Math.round(out.validationCount);
    out.seed = Math.round(out.seed);
    out.rotationNoiseRad = out.rotationNoiseDeg * DEG;
    out.translationNoiseMm = out.translationNoiseMm;
    return { ok: true, config: out };
  }

  var SCENARIOS = [
    {
      id: 'eih-clean',
      name: 'A · Eye-in-Hand 无噪声',
      note: '相机装在末端，多方向大角度运动且姿态覆盖良好：用于核对变换方向与无噪声精度门禁。',
      params: { mode: 'eye-in-hand', motionMode: 'multi-axis', poseCount: 10, validationCount: 4,
        rotationNoiseDeg: 0, translationNoiseMm: 0, rotationRangeDeg: 60, workspaceMm: 220, seed: 20261130 }
    },
    {
      id: 'eth-clean',
      name: 'B · Eye-to-Hand 无噪声',
      note: '相机固定在基座、标定板随末端运动：求 T_B_C，注意与 Eye-in-Hand 的输出方向不同。',
      params: { mode: 'eye-to-hand', motionMode: 'multi-axis', poseCount: 10, validationCount: 4,
        rotationNoiseDeg: 0, translationNoiseMm: 0, rotationRangeDeg: 60, workspaceMm: 220, seed: 20261131 }
    },
    {
      id: 'noisy',
      name: 'C · 多方向运动 + 中等噪声',
      note: '旋转 0.5°、平移 0.5 mm 的相机观测噪声：观察真值误差、拟合残差与独立验证误差的差别。',
      params: { mode: 'eye-in-hand', motionMode: 'multi-axis', poseCount: 12, validationCount: 4,
        rotationNoiseDeg: 0.5, translationNoiseMm: 0.5, rotationRangeDeg: 60, workspaceMm: 220, seed: 20261132 }
    },
    {
      id: 'few-noisy',
      name: 'D · 少量位姿 + 较高噪声',
      note: '只有 3 个位姿（2 组相对运动）且噪声较大：样本不足时误差显著放大，且不保证求解成功。',
      params: { mode: 'eye-in-hand', motionMode: 'multi-axis', poseCount: 3, validationCount: 3,
        rotationNoiseDeg: 2, translationNoiseMm: 2, rotationRangeDeg: 60, workspaceMm: 220, seed: 20261133 }
    },
    {
      id: 'degenerate-single-axis',
      name: 'E · 单轴旋转（退化）',
      note: '全部相对旋转共轴：旋转只在一个方向上被约束、平移秩亏，应判定为不可充分确定并拒绝输出完整标定。',
      params: { mode: 'eye-in-hand', motionMode: 'single-axis', poseCount: 8, validationCount: 0,
        rotationNoiseDeg: 0, translationNoiseMm: 0, rotationRangeDeg: 60, workspaceMm: 220, seed: 20261134 }
    },
    {
      id: 'ill-near-coaxial',
      name: 'F · 近似共轴 / 微小旋转（病态）',
      note: '轴摆幅仅约 1.5°：秩仍满但条件数很差，求解器应返回带警告的结果而不是宣称可靠标定。',
      params: { mode: 'eye-in-hand', motionMode: 'near-coaxial', poseCount: 8, validationCount: 3,
        rotationNoiseDeg: 0, translationNoiseMm: 0, rotationRangeDeg: 40, workspaceMm: 220, seed: 20261135 }
    }
  ];

  function scenarioList() {
    return SCENARIOS.map(function (s) {
      return { id: s.id, name: s.name, note: s.note, params: Object.assign({}, s.params) };
    });
  }

  function scenarioById(id) {
    return SCENARIOS.filter(function (s) { return s.id === id; })[0] || SCENARIOS[0];
  }

  // ---------------------------------------------------------------- 一键盘标定
  function calibrate(input) {
    var v = validateConfig(input);
    if (!v.ok) {
      return { ok: false, code: v.code, message: v.message, level: 'unobservable', reasons: v.errors, dataset: null };
    }
    var cfg = v.config;
    var dataset = generateDataset(cfg);
    var sol = solveFromPoses(cfg.mode, dataset.G, dataset.C);
    var observability = sol.observability || null;
    if (!sol.ok) {
      return {
        ok: false, code: sol.code, level: sol.level || 'unobservable',
        message: sol.message, reasons: sol.reasons || [],
        config: cfg, dataset: dataset, observability: observability,
        quality: sol.quality || null,
        X: null, metrics: null
      };
    }
    var metrics = evaluateResult(cfg.mode, sol.X, dataset);
    return {
      ok: true,
      code: sol.code,
      level: sol.level,
      solved: sol.level === 'solved',
      message: sol.message,
      reasons: sol.reasons,
      config: cfg,
      dataset: dataset,
      X: sol.X,
      truth: dataset.truth,
      observability: observability,
      quality: sol.quality || null,
      rotation: sol.rotation,
      translation: sol.translation,
      metrics: metrics
    };
  }

  // 仅用当前数据重新求解（不重新生成合成数据）
  function recalibrate(result) {
    if (!result || !result.dataset) {
      return { ok: false, code: 'no-dataset', level: 'unobservable', message: '没有可复用的数据集，请先重新生成。', reasons: [] };
    }
    var ds = result.dataset;
    var sol = solveFromPoses(ds.mode, ds.G, ds.C);
    if (!sol.ok) {
      return { ok: false, code: sol.code, level: sol.level || 'unobservable', message: sol.message,
        reasons: sol.reasons || [], dataset: ds, config: result.config, observability: sol.observability,
        quality: sol.quality || null, X: null, metrics: null };
    }
    return {
      ok: true, code: sol.code, level: sol.level, solved: sol.level === 'solved',
      message: sol.message, reasons: sol.reasons, config: result.config, dataset: ds,
      X: sol.X, truth: ds.truth, observability: sol.observability, quality: sol.quality || null,
      rotation: sol.rotation, translation: sol.translation,
      metrics: evaluateResult(ds.mode, sol.X, ds)
    };
  }

  // ---------------------------------------------------------------- 扫描（噪声 / 样本数）
  // 固定多种子重复试验，报告均值与离散程度；不挑选有利种子。
  function sweep(paramName, values, baseInput, opts) {
    var o = opts || {};
    var seeds = o.seeds || [7, 19, 31, 43, 57];
    var rows = [];
    for (var i = 0; i < values.length; i++) {
      var rot = [];
      var trans = [];
      var failures = 0;
      for (var s = 0; s < seeds.length; s++) {
        var input = Object.assign({}, baseInput);
        input[paramName] = values[i];
        input.seed = seeds[s];
        var r = calibrate(input);
        if (!r.ok || r.level === 'unobservable') { failures++; continue; }
        rot.push(r.metrics.truthError ? r.metrics.truthError.rotationDeg : 0);
        trans.push(r.metrics.truthError ? r.metrics.truthError.translationMm : 0);
      }
      var rs = residualStats(rot);
      var ts = residualStats(trans);
      rows.push({
        value: values[i],
        rotationMeanDeg: rs.mean,
        rotationSdDeg: stdDev(rot),
        translationMeanMm: ts.mean,
        translationSdMm: stdDev(trans),
        runs: seeds.length,
        failures: failures
      });
    }
    return { param: paramName, seeds: seeds, rows: rows };
  }

  // ---------------------------------------------------------------- 导出
  var api = {
    VERSION: VERSION,
    MODES: MODES,
    MOTION_MODES: MOTION_MODES,
    LEVELS: LEVELS,
    PARAM_SPECS: PARAM_SPECS,
    BASE_CONFIG: BASE_CONFIG,
    DEG: DEG,
    RAD2DEG: RAD2DEG,
    // 基础数学
    zeros: zeros,
    eye3: eye3,
    eye4: eye4,
    mat3Mul: mat3Mul,
    mat3T: mat3T,
    mat3Det: mat3Det,
    mat3MulVec: mat3MulVec,
    mat4Mul: mat4Mul,
    vecAdd: vecAdd,
    vecSub: vecSub,
    vecScale: vecScale,
    vecDot: vecDot,
    vecNorm: vecNorm,
    vecCross: vecCross,
    vecNormalize: vecNormalize,
    allFinite: allFinite,
    // 旋转
    quatNormalize: quatNormalize,
    quatMul: quatMul,
    quatConjugate: quatConjugate,
    quatCanonical: quatCanonical,
    quatFromMat: quatFromMat,
    quatToMat: quatToMat,
    axisAngleToMat: axisAngleToMat,
    matToAxisAngle: matToAxisAngle,
    eulerToMat: eulerToMat,
    matToEuler: matToEuler,
    so3Angle: so3Angle,
    projectToSO3: projectToSO3,
    // 刚体
    rigidFromMat4: rigidFromMat4,
    mat4FromRigid: mat4FromRigid,
    rigidInverse: rigidInverse,
    transformPoint: transformPoint,
    transformPointInverse: transformPointInverse,
    validateRigid: validateRigid,
    // 数值
    jacobiEigenSym: jacobiEigenSym,
    leastSquaresQR: leastSquaresQR,
    // 手眼标定
    relativeEyeInHand: relativeEyeInHand,
    relativeEyeToHand: relativeEyeToHand,
    buildRelativePairs: buildRelativePairs,
    solveAXXB: solveAXXB,
    solveFromPoses: solveFromPoses,
    meanSE3: meanSE3,
    impliedFixed: impliedFixed,
    orientationErrorDeg: orientationErrorDeg,
    translationErrorMm: translationErrorMm,
    residualStats: residualStats,
    evaluateResult: evaluateResult,
    // 合成数据
    makeRng: makeRng,
    generateDataset: generateDataset,
    truthFor: truthFor,
    // 配置与场景
    validateConfig: validateConfig,
    scenarioList: scenarioList,
    scenarioById: scenarioById,
    calibrate: calibrate,
    recalibrate: recalibrate,
    sweep: sweep
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.HandEyeCalibration = api;
})(typeof window !== 'undefined' ? window : globalThis);
