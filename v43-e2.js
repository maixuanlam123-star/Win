/* V4.3 thử nghiệm · E2 (chỉ chạy song song khi bật công tắc Thử nghiệm – KHÔNG thay bộ chọn mặc định A2).
   Quy tắc (theo báo cáo E1–E4 ngày 21/12): lấy phương pháp B7 chọn tại t; chỉ nhận điểm B7 khi đó là KNN hoặc DTW, còn ≥ 50 mẫu sau lọc giao nhau
   và trung vị khoảng cách ≤ ngưỡng (phân vị 25% các truy vấn đủ mẫu trong tập phát triển 80% đầu, khóa tại ranh giới). Ngược lại quay về B3.
   Ngưỡng khóa, tái lập từ gói KIEM-CHUNG-E1-E4-V4.2 (evaluate.py) với đủ độ chính xác. Không tự đổi ngưỡng theo dữ liệu mới. */
window.V43_E2 = {
  id: 'e2-v43-21122026', min_n: 50,
  kho: { 1: { KNN: 0.14546901505951582, DTW: 0.07777777777777778 }, 2: { KNN: 0.1214784653130044, DTW: 0.08888888888888889 } },
  nguon: 'KIEM-CHUNG-E1-E4-V4.2.zip · evaluate.py · phân vị 25% (nội suy tuyến tính) trung vị khoảng cách, t < ranh giới 80%, n ≥ 50'
};
