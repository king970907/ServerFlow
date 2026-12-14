# 程式錯誤

適用：INTERNAL_ERROR、500、codeError、ValueError、KeyError、NullPointerException、exception

## 找出觸發條件

程式錯誤通常在特定輸入下才會發生。從範例 log 找出原始訊息與 request_id，查看同一筆請求的輸入資料，例如缺少的欄位（KeyError）、格式不對的值（ValueError）、沒有初始化的物件（NullPointerException）。

## 與部署的關係

比對錯誤第一次出現的時間與最近一次部署。如果是部署之後才出現，優先考慮回滾，再修正並補上對應的測試。如果和部署無關，檢查是否有新的用戶端版本或資料格式送進來。

## 修正與預防

在入口驗證輸入，讓不合法的請求回 4xx 而不是 500；對可能為空的值做檢查；補上重現這個輸入的測試，確認修正後不會再發生。
