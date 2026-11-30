import DevViewer from "@/components/DevViewer";

// ファイルは起動のあとに置かれるので、リクエストのたびに読む（画面側は、10秒ごとに自分で取り直す）
export const dynamic = "force-dynamic";

export default function Page() {
  return <DevViewer />;
}
