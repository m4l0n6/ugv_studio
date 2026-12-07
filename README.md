# UGV Rover Blockly Studio (MVP v1)

Giao diện kéo thả khối lệnh kiểu Scratch chạy **offline 100%** cho **Waveshare UGV Rover PT Jetson Orin**.

## 1. Chạy thử chế độ giả lập trên Laptop Windows
```powershell
cd C:\Users\Admin\.gemini\antigravity\scratch\ugv_blockly
python server.py --mock --port 5050
```
Mở trình duyệt: `http://127.0.0.1:5050`

## 2. Chạy thật trên Jetson Orin Nano
1. Upload file `ugv_blockly.zip` vào thư mục `~/ugv_jetson/` bằng nút **Upload** ngay trên JupyterLab (`:8888`).
2. Mở Terminal trên JupyterLab và chạy:
   ```bash
   pkill -9 -f app.py
   cd ~/ugv_jetson
   unzip -o ugv_blockly.zip
   cd ugv_blockly
   ~/ugv_jetson/ugv-env/bin/python server.py --port 5050
   ```
3. Mở Chrome trên laptop/điện thoại cùng mạng và truy cập:
   `http://<IP_Jetson>:5050`
4. Nhấn `Ctrl + C` trong Terminal để dừng; khởi động lại xe (hoặc chạy `app.py`) để quay về web gốc `:5000`.
